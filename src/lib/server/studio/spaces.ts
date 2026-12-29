// Every place the brand lives, with what the Studio knows about it: the
// public page, the last sync result, whether the copy is pasted, and the
// drafts waiting for its channel. Pure: the caller loads the state.
import { brandPlatforms } from '#lib/data/brand.ts';
import { links, type LinkEntry } from '#lib/data/links.ts';
import type { ChecklistEntry, ChecklistState } from './checklist.ts';
import { isChannel, type Channel, type Draft } from './drafts.ts';
import { syncNotes, type FindingStatus, type SyncReport } from './report.ts';

export type SyncResult = { readonly status: FindingStatus; readonly notes: readonly string[] };

export type Space = {
	readonly id: string;
	readonly name: string;
	readonly profileUrl: string | null;
	readonly editUrl: string;
	readonly kind: 'api' | 'manual';
	// Null when the sync does not check this platform.
	readonly sync: SyncResult | null;
	// Null for platforms the sync job writes: there is nothing to paste.
	readonly pasted: { readonly state: ChecklistState; readonly at: string | null } | null;
	// Null for platforms that are not a channel drafts are written for.
	readonly drafts: {
		readonly channel: Channel;
		readonly toReview: number;
		readonly toPost: number;
	} | null;
	readonly needsYou: boolean;
};

// Checked by the sync but not a platform with copy of its own (the READMEs).
export type SyncOnly = { readonly id: string } & SyncResult;

export type SpacesState = {
	readonly checklist: readonly ChecklistEntry[];
	readonly sync: SyncReport | null;
	// Drafts that are not posted or rejected yet.
	readonly queue: readonly Pick<Draft, 'channel' | 'status'>[];
};

const NEEDS_A_LOOK: readonly FindingStatus[] = ['manual', 'drift', 'error'];

function waiting(queue: SpacesState['queue'], channel: Channel): NonNullable<Space['drafts']> {
	const mine = queue.filter((draft) => draft.channel === channel);
	return {
		channel,
		toReview: mine.filter((draft) => draft.status === 'draft').length,
		toPost: mine.filter((draft) => draft.status === 'approved').length
	};
}

// Platforms that need the owner come first; within that, the order of brand.ts.
export function buildSpaces(state: SpacesState): { spaces: Space[]; syncOnly: SyncOnly[] } {
	const results = new Map(state.sync?.platforms.map((platform) => [platform.id, platform]));

	const spaces = state.checklist.map(({ platform, state: pastedState, doneAt }): Space => {
		const result = results.get(platform.id);
		results.delete(platform.id);
		const sync = result ? { status: result.status, notes: syncNotes(result) } : null;
		const pasted = platform.sync === 'manual' ? { state: pastedState, at: doneAt } : null;
		const drafts = isChannel(platform.id) ? waiting(state.queue, platform.id) : null;
		return {
			id: platform.id,
			name: platform.name,
			profileUrl: platform.profileUrl ?? null,
			editUrl: platform.editUrl,
			kind: platform.sync,
			sync,
			pasted,
			drafts,
			needsYou:
				(sync !== null && NEEDS_A_LOOK.includes(sync.status)) ||
				(pasted !== null && pasted.state !== 'done') ||
				(drafts !== null && drafts.toReview + drafts.toPost > 0)
		};
	});

	return {
		spaces: [...spaces.filter((space) => space.needsYou), ...spaces.filter((space) => !space.needsYou)],
		syncOnly: [...results.values()].map((platform) => ({
			id: platform.id,
			status: platform.status,
			notes: syncNotes(platform)
		}))
	};
}

// Public pages from /links that have no copy of their own to keep in step.
export function otherPlaces(): LinkEntry[] {
	const profiles = new Set(brandPlatforms.map((platform) => platform.profileUrl));
	return links.filter((link) => link.url.startsWith('https://') && !profiles.has(link.url));
}
