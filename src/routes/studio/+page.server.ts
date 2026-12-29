import type { Actions, PageServerLoad } from './$types';
import { lintDraft } from '#lib/server/studio/drafts.js';
import { ownerStudio } from '#lib/server/studio/locals.js';
import {
	AUTO_ACTIONS,
	isAutoAction,
	overview,
	saveSettings
} from '#lib/server/studio/service.js';
import { buildSpaces } from '#lib/server/studio/spaces.js';

export const load: PageServerLoad = async ({ locals }) => {
	const { db } = ownerStudio(locals);
	const state = await overview(db);
	const { spaces } = buildSpaces({
		checklist: state.checklist,
		sync: state.sync?.report ?? null,
		queue: state.queue
	});

	return {
		sync: state.sync && {
			receivedAt: state.sync.receivedAt,
			overall: state.sync.report.overall,
			applied: state.sync.report.applied,
			runUrl: state.sync.report.runUrl
		},
		spaces: {
			total: spaces.length,
			needYou: spaces.filter((space) => space.needsYou).length
		},
		counts: state.draftCounts,
		queue: state.queue.map((draft) => ({
			id: draft.id,
			channel: draft.channel,
			title: draft.title,
			status: draft.status,
			createdBy: draft.createdBy,
			errors: lintDraft(draft, state.settings).filter((issue) => issue.severity === 'error').length
		})),
		cv: {
			stale: state.cv.stale,
			reportedAt: state.cv.lastBuild?.reportedAt ?? null,
			pages: state.cv.lastBuild?.pages ?? null
		},
		settings: state.settings,
		autoActions: Object.entries(AUTO_ACTIONS).map(([id, label]) => ({ id, label }))
	};
};

export const actions: Actions = {
	settings: async ({ request, locals }) => {
		const { db } = ownerStudio(locals);
		const form = await request.formData();
		await saveSettings(db, {
			sitePromotion: form.get('sitePromotion') === 'on',
			autoActions: form.getAll('autoAction').filter(isAutoAction)
		});
		return { saved: true };
	}
};
