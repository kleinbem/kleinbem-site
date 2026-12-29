import type { PageServerLoad } from './$types';
import { ownerStudio } from '#lib/server/studio/locals.js';
import { overview } from '#lib/server/studio/service.js';
import { buildSpaces, otherPlaces } from '#lib/server/studio/spaces.js';

export const load: PageServerLoad = async ({ locals }) => {
	const { db } = ownerStudio(locals);
	const state = await overview(db);
	return {
		...buildSpaces({
			checklist: state.checklist,
			sync: state.sync?.report ?? null,
			queue: state.queue
		}),
		others: otherPlaces().map(({ label, url, hint }) => ({ label, url, hint: hint ?? '' })),
		sync: state.sync && {
			receivedAt: state.sync.receivedAt,
			overall: state.sync.report.overall,
			runUrl: state.sync.report.runUrl
		}
	};
};
