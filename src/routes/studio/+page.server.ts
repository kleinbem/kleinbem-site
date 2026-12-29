import type { Actions, PageServerLoad } from './$types';
import { lintDraft } from '#lib/server/studio/drafts.js';
import { ownerStudio } from '#lib/server/studio/locals.js';
import { syncNotes } from '#lib/server/studio/report.js';
import {
	AUTO_ACTIONS,
	isAutoAction,
	overview,
	saveSettings
} from '#lib/server/studio/service.js';

export const load: PageServerLoad = async ({ locals }) => {
	const { db } = ownerStudio(locals);
	const state = await overview(db);
	const synced = new Map(state.sync?.report.platforms.map((platform) => [platform.id, platform]));

	const profiles = state.checklist.map(({ platform, state: pasted }) => {
		const result = synced.get(platform.id);
		synced.delete(platform.id);
		return {
			id: platform.id,
			name: platform.name,
			editUrl: platform.editUrl,
			kind: platform.sync,
			pasted: platform.sync === 'manual' ? pasted : null,
			status: result?.status ?? null,
			notes: result ? syncNotes(result) : []
		};
	});
	// Checked by the sync but not a profile with copy of its own (the READMEs).
	const others = [...synced.values()].map((platform) => ({
		id: platform.id,
		status: platform.status,
		notes: syncNotes(platform)
	}));

	return {
		sync: state.sync && {
			receivedAt: state.sync.receivedAt,
			overall: state.sync.report.overall,
			applied: state.sync.report.applied,
			runUrl: state.sync.report.runUrl
		},
		profiles,
		others,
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
