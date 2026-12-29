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
import { decideDraft, DRAFT_CHANGED, editDraft, loadSettings } from '#lib/server/studio/service.js';
import { getDraft } from '#lib/server/studio/store.js';
import { draftFromForm, revisionFromForm, typedValues } from '../form.js';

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

const STALE_FORM = 'This page is out of date. Reload it and look at the draft again.';

// Every form carries the revision that was on screen, so a decision or an
// edit never lands on text the owner has not seen.
async function decide(event: RequestEvent, action: DraftAction) {
	const { db } = ownerStudio(event.locals);
	const form = await event.request.formData();
	const revision = revisionFromForm(form);
	if (revision === null) return fail(400, { error: STALE_FORM });
	const decided = await decideDraft(db, 'owner', draftId(event.params.id), action, new Date(), {
		revision,
		postedUrl: form.get('postedUrl')
	});
	if (decided.ok) return { done: action };
	return fail(decided.error === DRAFT_CHANGED ? 409 : 400, { error: decided.error });
}

export const actions: Actions = {
	save: async ({ request, locals, params }) => {
		const { db } = ownerStudio(locals);
		const form = await request.formData();
		const revision = revisionFromForm(form);
		if (revision === null) return fail(400, { error: STALE_FORM, values: typedValues(form) });
		const edited = await editDraft(
			db,
			'owner',
			draftId(params.id),
			draftFromForm(form),
			new Date(),
			revision
		);
		if (!edited.ok) {
			const status = edited.error === DRAFT_CHANGED ? 409 : 400;
			return fail(status, { error: edited.error, values: typedValues(form) });
		}
		return { done: 'save' };
	},
	approve: (event) => decide(event, 'approve'),
	reject: (event) => decide(event, 'reject'),
	reopen: (event) => decide(event, 'reopen'),
	post: (event) => decide(event, 'post')
};
