import type { Handle } from '@sveltejs/kit/hooks';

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

function add_headers(headers: Headers) {
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
		if (!headers.has(name)) headers.set(name, value);
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	try {
		add_headers(response.headers);
		return response;
	} catch (err) {
		// Responses passed through from fetch() have immutable headers.
		if (!(err instanceof TypeError)) throw err;
		const copy = new Response(response.body, response);
		add_headers(copy.headers);
		return copy;
	}
};
