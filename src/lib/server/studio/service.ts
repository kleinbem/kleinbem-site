// What the Studio can do, for the pages and the MCP tools alike.
import { checklistEntries, cvSsotHash, type ChecklistEntry } from './checklist.ts';
import {
	canEdit,
	lintDraft,
	nextStatus,
	parseDraftContent,
	parsePostedUrl,
	type Actor,
	type Draft,
	type DraftAction,
	type DraftStatus,
	type LintIssue
} from './drafts.ts';
import { fail, ok, type Result, type SqlDatabase } from './sql.ts';
import {
	checklistMarks,
	draftCounts,
	findDraftByOrigin,
	getDraft,
	getSetting,
	insertDraft,
	latestCvBuild,
	latestSyncReport,
	listDrafts,
	setDraftStatus,
	setSetting,
	updateDraftContent,
	type CvBuild,
	type StoredReport
} from './store.ts';

// What the weekly routine may do without asking: reversible, and nothing is
// published. Nothing is on until the owner switches it on.
export const AUTO_ACTIONS = {
	'drift-check': 'Run the read-only profile drift check',
	'cv-rebuild': 'Rebuild the CV and sync it to Google Drive when the SSOT changed',
	'file-drafts': 'File launch drafts for new blog posts and releases'
} as const;
export type AutoAction = keyof typeof AUTO_ACTIONS;

export type StudioSettings = {
	readonly sitePromotion: boolean;
	readonly autoActions: readonly AutoAction[];
};

export type StudioOverview = {
	readonly sync: StoredReport | null;
	readonly checklist: readonly ChecklistEntry[];
	readonly draftCounts: Record<DraftStatus, number>;
	readonly queue: readonly Draft[];
	readonly cv: { readonly ssotHash: string; readonly lastBuild: CvBuild | null; readonly stale: boolean };
	readonly settings: StudioSettings;
};

export function isAutoAction(value: unknown): value is AutoAction {
	return typeof value === 'string' && Object.hasOwn(AUTO_ACTIONS, value);
}

export async function loadSettings(db: SqlDatabase): Promise<StudioSettings> {
	const [promotion, actions] = await Promise.all([
		getSetting(db, 'site_promotion'),
		getSetting(db, 'auto_actions')
	]);
	const stored: unknown = actions === null ? [] : JSON.parse(actions);
	return {
		sitePromotion: promotion === 'on',
		autoActions: Array.isArray(stored) ? stored.filter(isAutoAction) : []
	};
}

export async function saveSettings(db: SqlDatabase, settings: StudioSettings): Promise<void> {
	await setSetting(db, 'site_promotion', settings.sitePromotion ? 'on' : 'off');
	await setSetting(db, 'auto_actions', JSON.stringify(settings.autoActions));
}

export async function overview(db: SqlDatabase): Promise<StudioOverview> {
	const [sync, marks, counts, queue, lastBuild, settings, ssotHash] = await Promise.all([
		latestSyncReport(db),
		checklistMarks(db),
		draftCounts(db),
		listDrafts(db, { statuses: ['draft', 'approved'], oldestFirst: true }),
		latestCvBuild(db),
		loadSettings(db),
		cvSsotHash()
	]);
	return {
		sync,
		checklist: await checklistEntries(marks),
		draftCounts: counts,
		queue,
		cv: { ssotHash, lastBuild, stale: lastBuild?.ssotHash !== ssotHash },
		settings
	};
}

export type FiledDraft = {
	readonly draft: Draft;
	// False when a draft for the same origin and channel was already there.
	readonly created: boolean;
	readonly issues: readonly LintIssue[];
};

export const DRAFT_CHANGED = 'the draft changed since it was read: read it again';

// Filing twice for the same origin and channel returns the first draft, so a
// routine that runs again does not fill the queue with copies.
export async function fileDraft(
	db: SqlDatabase,
	actor: Actor,
	raw: unknown,
	now: Date
): Promise<Result<FiledDraft>> {
	const content = parseDraftContent(raw);
	if (!content.ok) return content;
	const settings = await loadSettings(db);
	const { origin, channel } = content.value;
	const filed = (draft: Draft, created: boolean) =>
		ok({ draft, created, issues: lintDraft(draft, settings) });

	const existing = origin === '' ? null : await findDraftByOrigin(db, origin, channel);
	if (existing) return filed(existing, false);
	const inserted = await insertDraft(db, content.value, actor, now);
	if (inserted) return filed(inserted, true);
	// Another caller filed the same origin and channel in between.
	const winner = await findDraftByOrigin(db, origin, channel);
	return winner ? filed(winner, false) : fail('the draft could not be filed');
}

// `basedOn` is the revision the caller read: the edit lands only if nothing
// changed since. The origin says what a draft answers and stays as filed.
export async function editDraft(
	db: SqlDatabase,
	actor: Actor,
	id: number,
	raw: unknown,
	now: Date,
	basedOn: number
): Promise<Result<FiledDraft>> {
	const current = await getDraft(db, id);
	if (!current) return fail(`no draft ${id}`);
	if (basedOn !== current.revision) return fail(DRAFT_CHANGED);
	if (!canEdit(current.status, actor)) {
		return fail(`a ${current.status} draft cannot be edited by the ${actor}`);
	}
	const parsed = parseDraftContent(raw);
	if (!parsed.ok) return parsed;
	if (parsed.value.origin !== '' && parsed.value.origin !== current.origin) {
		return fail('the origin of a draft cannot be changed');
	}
	const content = { ...parsed.value, origin: current.origin };
	const taken = async () => {
		const other =
			content.origin === '' ? null : await findDraftByOrigin(db, content.origin, content.channel);
		return other && other.id !== id
			? fail(`draft ${other.id} already covers ${content.origin} on ${content.channel}`)
			: null;
	};
	const before = await taken();
	if (before) return before;
	const draft = await updateDraftContent(db, current, content, actor, now);
	// Nothing written: the channel was taken in between, or the draft changed.
	if (!draft) return (await taken()) ?? fail(DRAFT_CHANGED);
	return ok({ draft, created: false, issues: lintDraft(draft, await loadSettings(db)) });
}

// The decision applies to the revision the owner looked at, and to no other.
export async function decideDraft(
	db: SqlDatabase,
	actor: Actor,
	id: number,
	action: DraftAction,
	now: Date,
	seen: { readonly revision: number; readonly postedUrl?: unknown }
): Promise<Result<Draft>> {
	const current = await getDraft(db, id);
	if (!current) return fail(`no draft ${id}`);
	if (seen.revision !== current.revision) return fail(DRAFT_CHANGED);
	const status = nextStatus(current, action, actor, lintDraft(current, await loadSettings(db)));
	if (!status.ok) return status;
	const postedUrl = action === 'post' ? parsePostedUrl(seen.postedUrl) : ok(null);
	if (!postedUrl.ok) return postedUrl;
	const draft = await setDraftStatus(db, current, status.value, postedUrl.value, now);
	return draft ? ok(draft) : fail(DRAFT_CHANGED);
}
