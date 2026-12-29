// The Worker side of Brand Studio: reads the bindings, checks access and
// hands the routes their database. Imported only by hooks.server.ts, and
// only on Studio paths, because cloudflare:workers does not exist while
// prerendering.
import { env } from 'cloudflare:workers';
import { studioAccess, type StudioArea } from './access.ts';
import { d1Database } from './d1.ts';
import { ensureSchema } from './schema.ts';
import type { StudioContext } from './locals.ts';

export type StudioGate =
	| { readonly kind: 'open'; readonly context: StudioContext }
	| { readonly kind: 'login' }
	| { readonly kind: 'deny' }
	| { readonly kind: 'unavailable' };

// A flag, not a shared promise: workerd does not let one request await
// another request's I/O. Two requests may both migrate; every step is safe
// to repeat.
let schemaReady = false;

export async function openStudio(
	area: StudioArea,
	request: { readonly authorization: string | null; readonly sessionCookie: string | undefined }
): Promise<StudioGate> {
	const access = await studioAccess(area, request, {
		sessionSecret: env.AUTH_SESSION_SECRET,
		agentToken: env.STUDIO_AGENT_TOKEN
	});
	if (access.kind !== 'allow') return access;
	if (!env.STUDIO_DB) return { kind: 'unavailable' };

	const db = d1Database(env.STUDIO_DB);
	if (!schemaReady) {
		await ensureSchema(db);
		schemaReady = true;
	}
	return { kind: 'open', context: { actor: access.actor, db } };
}
