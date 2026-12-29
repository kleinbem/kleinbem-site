// Who may use Brand Studio. The site's login is open to any visitor, so a
// session alone proves nothing: the owner is whoever Authentik puts in the
// staff group. Agents show a Bearer token, which opens the API and nothing else.
import { jwtVerify } from 'jose';

export const STUDIO_GROUP = 'staff';

export type StudioActor =
	| { readonly kind: 'owner'; readonly name: string }
	| { readonly kind: 'agent' };

export type StudioArea = 'page' | 'api';

export type StudioAccess =
	| { readonly kind: 'allow'; readonly actor: StudioActor }
	// No usable session yet: signing in may turn out to be the owner.
	| { readonly kind: 'login' }
	| { readonly kind: 'deny' };

type SessionStanding =
	| { readonly kind: 'owner'; readonly name: string }
	| { readonly kind: 'visitor' }
	| { readonly kind: 'none' };

export function studioArea(pathname: string): StudioArea | null {
	if (pathname === '/studio' || pathname.startsWith('/studio/')) return 'page';
	if (pathname.startsWith('/api/studio/')) return 'api';
	return null;
}

// `groups` comes from Authentik's profile scope in the ID token.
export function isStaff(groups: unknown): boolean {
	return Array.isArray(groups) && groups.includes(STUDIO_GROUP);
}

async function sessionStanding(
	sessionCookie: string | undefined,
	sessionSecret: string
): Promise<SessionStanding> {
	if (!sessionCookie) return { kind: 'none' };
	try {
		const { payload } = await jwtVerify(sessionCookie, new TextEncoder().encode(sessionSecret), {
			algorithms: ['HS256']
		});
		// Sessions minted before the claim existed say nothing either way.
		if (typeof payload.staff !== 'boolean') return { kind: 'none' };
		if (!payload.staff) return { kind: 'visitor' };
		const name = typeof payload.name === 'string' && payload.name !== '' ? payload.name : 'owner';
		return { kind: 'owner', name };
	} catch {
		// Expired or tampered: the same as no session.
		return { kind: 'none' };
	}
}

async function sha256(input: string): Promise<Uint8Array> {
	return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
}

// Compares digests, so neither length nor content leaks through timing.
export async function isAgentToken(
	authorization: string | null,
	expectedToken: string | undefined
): Promise<boolean> {
	if (!expectedToken || !authorization?.startsWith('Bearer ')) return false;
	const [given, expected] = await Promise.all([
		sha256(authorization.slice('Bearer '.length)),
		sha256(expectedToken)
	]);
	let difference = 0;
	for (let index = 0; index < expected.length; index += 1) {
		difference |= (given[index] ?? 0) ^ (expected[index] ?? 0);
	}
	return difference === 0;
}

// Pages are for the owner's browser session, the API for the agent token.
// Neither credential works on the other side.
export async function studioAccess(
	area: StudioArea,
	request: { readonly authorization: string | null; readonly sessionCookie: string | undefined },
	secrets: { readonly sessionSecret: string; readonly agentToken: string | undefined }
): Promise<StudioAccess> {
	if (area === 'api') {
		return (await isAgentToken(request.authorization, secrets.agentToken))
			? { kind: 'allow', actor: { kind: 'agent' } }
			: { kind: 'deny' };
	}
	const standing = await sessionStanding(request.sessionCookie, secrets.sessionSecret);
	if (standing.kind === 'owner') return { kind: 'allow', actor: standing };
	return standing.kind === 'none' ? { kind: 'login' } : { kind: 'deny' };
}
