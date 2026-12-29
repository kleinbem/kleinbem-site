import type { LayoutServerLoad } from './$types';
import { ownerStudio } from '#lib/server/studio/locals.js';

// Private and per-request: never prerendered.
export const prerender = false;

export const load: LayoutServerLoad = ({ locals }) => {
	return { owner: ownerStudio(locals).name };
};
