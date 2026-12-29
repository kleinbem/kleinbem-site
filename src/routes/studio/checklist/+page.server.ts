import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { checklistEntries, checklistPlatforms } from '#lib/server/studio/checklist.js';
import { ownerStudio } from '#lib/server/studio/locals.js';
import { checklistMarks, clearChecklist, markChecklist } from '#lib/server/studio/store.js';

export const load: PageServerLoad = async ({ locals }) => {
	const { db } = ownerStudio(locals);
	const entries = await checklistEntries(await checklistMarks(db));
	return {
		entries: entries.map(({ platform, hash, state, doneAt }) => ({
			id: platform.id,
			name: platform.name,
			editUrl: platform.editUrl,
			kind: platform.sync,
			steps: platform.steps ?? [],
			fields: platform.fields.map((field) => ({
				id: field.id,
				label: field.label,
				text: field.text,
				length: [...field.text].length,
				maxLength: field.maxLength ?? null
			})),
			hash,
			state,
			doneAt
		}))
	};
};

function knownPlatform(value: FormDataEntryValue | null): string | null {
	return typeof value === 'string' && checklistPlatforms().some((platform) => platform.id === value)
		? value
		: null;
}

export const actions: Actions = {
	// The form carries the hash of the copy that was on screen. If the copy
	// changed since the page loaded, the entry shows as stale right away.
	done: async ({ request, locals }) => {
		const { db } = ownerStudio(locals);
		const form = await request.formData();
		const platform = knownPlatform(form.get('platform'));
		const hash = form.get('hash');
		if (platform === null || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
			return fail(400, { error: 'Unknown platform or copy version.' });
		}
		await markChecklist(db, platform, hash, new Date());
		return { marked: platform };
	},
	undo: async ({ request, locals }) => {
		const { db } = ownerStudio(locals);
		const platform = knownPlatform((await request.formData()).get('platform'));
		if (platform === null) return fail(400, { error: 'Unknown platform.' });
		await clearChecklist(db, platform);
		return { marked: platform };
	}
};
