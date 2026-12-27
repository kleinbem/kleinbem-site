import { env } from 'cloudflare:workers';
import type { RequestHandler } from './$types';
import {
	buildContactEmail,
	parseContactBody,
	validateContactFields,
	type ContactBody
} from '#lib/server/contact.js';

export const prerender = false;

const UPSTREAM_TIMEOUT_MS = 10_000;

async function verifyTurnstile(
	token: string,
	secret: string,
	ip: string | null
): Promise<boolean> {
	try {
		const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
			signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
		});
		if (!res.ok) return false;
		const data = (await res.json()) as { success?: boolean };
		return data.success === true;
	} catch (err) {
		console.error('Turnstile verification request failed', err);
		return false;
	}
}

// The home page asks this before showing the form. Workers reads secrets at deploy
// time: to enable it, add RESEND_API_KEY to ci.yaml's secret push, then deploy.
export const GET: RequestHandler = async () =>
	Response.json(
		{ enabled: Boolean(env.RESEND_API_KEY) },
		{ headers: { 'Cache-Control': 'no-store' } }
	);

export const POST: RequestHandler = async ({ request }) => {
	if (!env.RESEND_API_KEY) {
		return Response.json({ error: 'Contact form is not available' }, { status: 503 });
	}

	let body: ContactBody | null;
	try {
		body = parseContactBody(await request.json());
	} catch {
		body = null;
	}
	if (!body) {
		return Response.json({ error: 'Invalid request body' }, { status: 400 });
	}

	if (body.company) {
		// Bot filled the honeypot — pretend success, drop it silently.
		return Response.json({ ok: true });
	}

	if (env.TURNSTILE_SECRET_KEY) {
		const ip = request.headers.get('CF-Connecting-IP');
		const ok = body.turnstileToken
			? await verifyTurnstile(body.turnstileToken, env.TURNSTILE_SECRET_KEY, ip)
			: false;
		if (!ok) {
			return Response.json({ error: 'Verification failed — please try again' }, { status: 400 });
		}
	}

	const valid = validateContactFields(body);
	if (!valid) {
		return Response.json({ error: 'Missing or invalid fields' }, { status: 400 });
	}

	let res: Response;
	try {
		res = await fetch('https://api.resend.com/emails', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${env.RESEND_API_KEY}`,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(buildContactEmail(valid)),
			signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
		});
	} catch (err) {
		console.error('Resend request failed', err);
		return Response.json({ error: 'Failed to send message' }, { status: 502 });
	}

	if (!res.ok) {
		console.error('Resend send failed', res.status, await res.text());
		return Response.json({ error: 'Failed to send message' }, { status: 502 });
	}

	return Response.json({ ok: true });
};
