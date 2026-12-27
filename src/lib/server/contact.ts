// Pure validation and email formatting helpers for /api/contact.
// Kept free of cloudflare:workers imports so node --test runs directly against them.

// company is a hidden honeypot field: real visitors never fill it in.
export const CONTACT_FIELD_LIMITS = {
	name: 200,
	email: 320,
	message: 10_000,
	company: 200,
	turnstileToken: 4096
} as const;

export type ContactBody = Partial<Record<keyof typeof CONTACT_FIELD_LIMITS, string>>;

export type ValidContact = {
	name: string;
	email: string;
	message: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const CONTACT_TO = 'martin.kleinberger@kleinbem.dev';

export function parseContactBody(raw: unknown): ContactBody | null {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
	const body: ContactBody = {};
	for (const [field, limit] of Object.entries(CONTACT_FIELD_LIMITS) as [
		keyof ContactBody,
		number
	][]) {
		const value = (raw as Record<string, unknown>)[field];
		if (value === undefined || value === null) continue;
		if (typeof value !== 'string' || value.length > limit) return null;
		body[field] = value;
	}
	return body;
}

/** Strips CR/LF to prevent email header/subject injection. */
function sanitizeHeaderValue(value: string): string {
	return value.replace(/[\r\n]+/g, ' ').trim();
}

export function validateContactFields(body: ContactBody): ValidContact | null {
	const name = sanitizeHeaderValue(body.name ?? '');
	const email = sanitizeHeaderValue(body.email ?? '');
	const message = (body.message ?? '').trim();
	if (!name || !message || !EMAIL_RE.test(email)) return null;
	return { name, email, message };
}

export function buildContactEmail(contact: ValidContact) {
	return {
		from: 'kleinbem.dev contact form <contact@kleinbem.dev>',
		to: CONTACT_TO,
		reply_to: contact.email,
		subject: `Website contact from ${contact.name}`,
		text: `${contact.message}\n\n— ${contact.name} (${contact.email})`
	};
}
