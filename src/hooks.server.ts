import type { Handle } from '@sveltejs/kit/hooks';

// _headers only reaches static assets on Workers; rendered pages and
// endpoints get the same headers here.
const SECURITY_HEADERS: Record<string, string> = {
	'X-Frame-Options': 'DENY',
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'strict-origin-when-cross-origin',
	'Permissions-Policy': 'geolocation=(), camera=(), microphone=()'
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
