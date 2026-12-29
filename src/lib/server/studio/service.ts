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
	const [sync, marks, counts, open, approved, lastBuild, settings, ssotHash] = await Promise.all([
		latestSyncReport(db),
		checklistMarks(db),
		draftCounts(db),
		listDrafts(db, { status: 'draft' }),
		listDrafts(db, { status: 'approved' }),
		latestCvBuild(db),
		loadSettings(db),
		cvSsotHash()
	]);
	return {
		sync,
		checklist: await checklistEntries(marks),
		draftCounts: counts,
		queue: [...open, ...approved].sort((a, b) => a.id - b.id),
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
	if (content.value.origin !== '') {
		const existing = await findDraftByOrigin(db, content.value.origin, content.value.channel);
		if (existing) {
			return ok({ draft: existing, created: false, issues: lintDraft(existing, settings) });
		}
	}
	const draft = await insertDraft(db, content.value, actor, now);
	return ok({ draft, created: true, issues: lintDraft(draft, settings) });
}

export async function editDraft(
	db: SqlDatabase,
	actor: Actor,
	id: number,
	raw: unknown,
	now: Date
): Promise<Result<FiledDraft>> {
	const current = await getDraft(db, id);
	if (!current) return fail(`no draft ${id}`);
	if (!canEdit(current.status, actor)) {
		return fail(`a ${current.status} draft cannot be edited by the ${actor}`);
	}
	const content = parseDraftContent(raw);
	if (!content.ok) return content;
	await updateDraftContent(db, id, content.value, now);
	const draft = await getDraft(db, id);
	if (!draft) return fail(`draft ${id} disappeared`);
	return ok({ draft, created: false, issues: lintDraft(draft, await loadSettings(db)) });
}

export async function decideDraft(
	db: SqlDatabase,
	actor: Actor,
	id: number,
	action: DraftAction,
	now: Date,
	rawPostedUrl?: unknown
): Promise<Result<Draft>> {
	const current = await getDraft(db, id);
	if (!current) return fail(`no draft ${id}`);
	const status = nextStatus(current, action, actor, lintDraft(current, await loadSettings(db)));
	if (!status.ok) return status;
	const postedUrl = action === 'post' ? parsePostedUrl(rawPostedUrl) : ok(null);
	if (!postedUrl.ok) return postedUrl;
	await setDraftStatus(db, id, status.value, postedUrl.value, now);
	const draft = await getDraft(db, id);
	return draft ? ok(draft) : fail(`draft ${id} disappeared`);
}
