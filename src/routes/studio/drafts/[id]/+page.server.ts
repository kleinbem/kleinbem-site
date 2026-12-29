import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import {
	CHANNELS,
	canEdit,
	lintDraft,
	postLength,
	splitPosts,
	type DraftAction
} from '#lib/server/studio/drafts.js';
import { ownerStudio } from '#lib/server/studio/locals.js';
import { decideDraft, editDraft, loadSettings } from '#lib/server/studio/service.js';
import { getDraft } from '#lib/server/studio/store.js';
import { draftFromForm, typedValues } from '../form.js';

function draftId(param: string): number {
	if (!/^[1-9]\d{0,8}$/.test(param)) error(404, 'Not found');
	return Number(param);
}

export const load: PageServerLoad = async ({ locals, params }) => {
	const { db } = ownerStudio(locals);
	const [draft, settings] = await Promise.all([getDraft(db, draftId(params.id)), loadSettings(db)]);
	if (!draft) error(404, 'Not found');
	const channel = CHANNELS[draft.channel];
	return {
		draft,
		channel: { label: channel.label, limit: channel.limit, thread: channel.thread },
		channels: Object.entries(CHANNELS).map(([id, entry]) => ({ id, label: entry.label })),
		posts: splitPosts(draft.channel, draft.body).map((post) => ({
			text: post,
			length: postLength(draft.channel, post)
		})),
		issues: lintDraft(draft, settings),
		editable: canEdit(draft.status, 'owner')
	};
};

async function decide(event: RequestEvent, action: DraftAction) {
	const { db } = ownerStudio(event.locals);
	const postedUrl = action === 'post' ? (await event.request.formData()).get('postedUrl') : null;
	const decided = await decideDraft(
		db,
		'owner',
		draftId(event.params.id),
		action,
		new Date(),
		postedUrl
	);
	return decided.ok ? { done: action } : fail(400, { error: decided.error });
}

export const actions: Actions = {
	save: async ({ request, locals, params }) => {
		const { db } = ownerStudio(locals);
		const form = await request.formData();
		const edited = await editDraft(db, 'owner', draftId(params.id), draftFromForm(form), new Date());
		if (!edited.ok) return fail(400, { error: edited.error, values: typedValues(form) });
		return { done: 'save' };
	},
	approve: (event) => decide(event, 'approve'),
	reject: (event) => decide(event, 'reject'),
	reopen: (event) => decide(event, 'reopen'),
	post: (event) => decide(event, 'post')
};
