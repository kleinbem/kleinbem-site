import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { CHANNELS, isChannel, lintDraft, type DraftStatus } from '#lib/server/studio/drafts.js';
import { ownerStudio } from '#lib/server/studio/locals.js';
import { fileDraft, loadSettings } from '#lib/server/studio/service.js';
import { listDrafts } from '#lib/server/studio/store.js';
import { draftFromForm, typedValues } from './form.js';

const VIEWS = {
	open: ['draft', 'approved'],
	posted: ['posted'],
	rejected: ['rejected']
} as const satisfies Record<string, readonly DraftStatus[]>;
type View = keyof typeof VIEWS;

function isView(value: string | null): value is View {
	return value !== null && Object.hasOwn(VIEWS, value);
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const { db } = ownerStudio(locals);
	const requested = url.searchParams.get('view');
	const view: View = isView(requested) ? requested : 'open';
	const statuses: readonly DraftStatus[] = VIEWS[view];
	const requestedChannel = url.searchParams.get('channel');
	const channel = isChannel(requestedChannel) ? requestedChannel : undefined;
	const [drafts, settings] = await Promise.all([
		listDrafts(db, { statuses, channel }),
		loadSettings(db)
	]);
	return {
		view,
		channel: channel ? { id: channel, label: CHANNELS[channel].label } : null,
		views: Object.keys(VIEWS),
		channels: Object.entries(CHANNELS).map(([id, channel]) => ({ id, label: channel.label })),
		drafts: drafts.map((draft) => ({
			id: draft.id,
			channel: draft.channel,
			title: draft.title,
			status: draft.status,
			createdBy: draft.createdBy,
			origin: draft.origin,
			updatedAt: draft.updatedAt,
			errors: lintDraft(draft, settings).filter((issue) => issue.severity === 'error').length
		}))
	};
};

export const actions: Actions = {
	create: async ({ request, locals }) => {
		const { db } = ownerStudio(locals);
		const form = await request.formData();
		const filed = await fileDraft(db, 'owner', draftFromForm(form), new Date());
		if (!filed.ok) return fail(400, { error: filed.error, values: typedValues(form) });
		redirect(303, `/studio/drafts/${filed.value.draft.id}`);
	}
};
