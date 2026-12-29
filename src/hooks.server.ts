import type { RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE } from '#lib/server/auth.js';
import { studioArea, type StudioArea } from '#lib/server/studio/access.js';

// _headers only reaches static assets on Workers; rendered pages and
// endpoints get the same headers here.
const CONTENT_SECURITY_POLICY = [
	"default-src 'self'",
	"script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: https:",
	"font-src 'self' data:",
	"connect-src 'self' https://challenges.cloudflare.com https://cloudflareinsights.com",
	'frame-src https://challenges.cloudflare.com',
	"object-src 'none'",
	"base-uri 'self'",
	"frame-ancestors 'none'",
	"form-action 'self'"
].join('; ');

const SECURITY_HEADERS: Record<string, string> = {
	'X-Frame-Options': 'DENY',
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'strict-origin-when-cross-origin',
	'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
	'Strict-Transport-Security': 'max-age=31536000',
	'Content-Security-Policy': CONTENT_SECURITY_POLICY
};

// Private pages stay out of search engines and out of every cache.
const STUDIO_HEADERS: Record<string, string> = {
	'X-Robots-Tag': 'noindex, nofollow',
	'Cache-Control': 'no-store'
};

function add_headers(headers: Headers, is_studio: boolean) {
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
		if (!headers.has(name)) headers.set(name, value);
	}
	if (!is_studio) return;
	for (const [name, value] of Object.entries(STUDIO_HEADERS)) headers.set(name, value);
}

const NO_STORE = { 'Cache-Control': 'no-store' };

// Brand Studio is private: nothing under it is resolved before this passes.
// Returns the response that ends the request, or nothing to go on.
async function gateStudio(event: RequestEvent, area: StudioArea): Promise<Response | undefined> {
	// Loaded here, not at the top: it imports cloudflare:workers, and this
	// file also runs while prerendering.
	const { openStudio } = await import('#lib/server/studio/runtime.js');
	const gate = await openStudio(area, {
		authorization: event.request.headers.get('authorization'),
		sessionCookie: event.cookies.get(SESSION_COOKIE)
	});
	switch (gate.kind) {
		case 'open':
			event.locals.studio = gate.context;
			return undefined;
		case 'login': {
			const back = encodeURIComponent(event.url.pathname + event.url.search);
			return new Response(null, {
				status: 302,
				headers: { ...NO_STORE, Location: `/auth/login?redirect=${back}` }
			});
		}
		case 'unavailable':
			return new Response('Brand Studio has no database yet.', { status: 503, headers: NO_STORE });
		case 'deny':
			return area === 'api'
				? Response.json(
						{ error: 'unauthorized' },
						{ status: 401, headers: { ...NO_STORE, 'WWW-Authenticate': 'Bearer' } }
					)
				: new Response('Not found', { status: 404, headers: NO_STORE });
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	const area = studioArea(event.url.pathname);
	const response = (area && (await gateStudio(event, area))) ?? (await resolve(event));
	try {
		add_headers(response.headers, area !== null);
		return response;
	} catch (err) {
		// Responses passed through from fetch() have immutable headers.
		if (!(err instanceof TypeError)) throw err;
		const copy = new Response(response.body, response);
		add_headers(copy.headers, area !== null);
		return copy;
	}
};
