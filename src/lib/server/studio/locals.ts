// How routes get the Studio's database. hooks.server.ts gates every Studio
// path first; asking again here keeps a route closed if that ever changes.
import { error } from '@sveltejs/kit';
import type { StudioActor } from './access.ts';
import type { SqlDatabase } from './sql.ts';

export type StudioContext = { readonly actor: StudioActor; readonly db: SqlDatabase };

export function ownerStudio(locals: App.Locals): { db: SqlDatabase; name: string } {
	const studio = locals.studio;
	if (studio?.actor.kind !== 'owner') error(404, 'Not found');
	return { db: studio.db, name: studio.actor.name };
}

export function agentStudio(locals: App.Locals): { db: SqlDatabase } {
	const studio = locals.studio;
	if (studio?.actor.kind !== 'agent') error(401, 'Unauthorized');
	return { db: studio.db };
}
