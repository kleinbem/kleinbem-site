// All SQL of Brand Studio. Callers pass the clock in, so tests are exact.
import type { ChecklistMark } from './checklist.ts';
import {
	isChannel,
	type Actor,
	type Channel,
	type Draft,
	type DraftContent,
	type DraftStatus
} from './drafts.ts';
import type { SyncReport } from './report.ts';
import { integer, optionalText, text, type SqlDatabase, type SqlRow } from './sql.ts';

const DRAFT_STATUSES: readonly DraftStatus[] = ['draft', 'approved', 'posted', 'rejected'];
// One report a week plus one per deploy: this keeps about a year.
const KEPT_REPORTS = 120;

export type StoredReport = { readonly receivedAt: string; readonly report: SyncReport };
export type CvBuild = {
	readonly reportedAt: string;
	readonly ssotHash: string;
	readonly pages: number;
	readonly note: string;
};

function draftFromRow(row: SqlRow): Draft {
	const channel = text(row, 'channel');
	const status = text(row, 'status');
	const createdBy = text(row, 'created_by');
	if (!isChannel(channel)) throw new TypeError(`Unknown channel in database: ${channel}`);
	if (!(DRAFT_STATUSES as readonly string[]).includes(status)) {
		throw new TypeError(`Unknown draft status in database: ${status}`);
	}
	if (createdBy !== 'owner' && createdBy !== 'agent') {
		throw new TypeError(`Unknown draft author in database: ${createdBy}`);
	}
	const sources: unknown = JSON.parse(text(row, 'sources'));
	if (!Array.isArray(sources) || !sources.every((source) => typeof source === 'string')) {
		throw new TypeError('Draft sources are not a list of strings');
	}
	return {
		id: integer(row, 'id'),
		channel,
		title: text(row, 'title'),
		body: text(row, 'body'),
		sources,
		origin: text(row, 'origin'),
		status: status as DraftStatus,
		revision: integer(row, 'revision'),
		createdBy,
		agentWritten: integer(row, 'agent_written') === 1,
		createdAt: text(row, 'created_at'),
		updatedAt: text(row, 'updated_at'),
		decidedAt: optionalText(row, 'decided_at'),
		postedUrl: optionalText(row, 'posted_url')
	};
}

// Filters and sorts in SQL, so the row limit applies to what was asked for.
export async function listDrafts(
	db: SqlDatabase,
	filter: { statuses?: readonly DraftStatus[]; channel?: Channel; oldestFirst?: boolean } = {}
): Promise<Draft[]> {
	const where: string[] = [];
	const params: string[] = [];
	if (filter.statuses !== undefined) {
		if (filter.statuses.length === 0) return [];
		where.push(`status IN (${filter.statuses.map(() => '?').join(', ')})`);
		params.push(...filter.statuses);
	}
	if (filter.channel !== undefined) {
		where.push('channel = ?');
		params.push(filter.channel);
	}
	const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
	const order = filter.oldestFirst ? 'ASC' : 'DESC';
	const rows = await db.query(
		`SELECT * FROM drafts ${clause} ORDER BY id ${order} LIMIT 200`,
		params
	);
	return rows.map(draftFromRow);
}

export async function getDraft(db: SqlDatabase, id: number): Promise<Draft | null> {
	const rows = await db.query('SELECT * FROM drafts WHERE id = ?', [id]);
	return rows[0] ? draftFromRow(rows[0]) : null;
}

export async function findDraftByOrigin(
	db: SqlDatabase,
	origin: string,
	channel: Channel
): Promise<Draft | null> {
	const rows = await db.query(
		"SELECT * FROM drafts WHERE origin = ? AND origin <> '' AND channel = ? LIMIT 1",
		[origin, channel]
	);
	return rows[0] ? draftFromRow(rows[0]) : null;
}

// Returns null when a draft for the same origin and channel already exists
// (the unique index decides, so two callers at once cannot both insert).
export async function insertDraft(
	db: SqlDatabase,
	content: DraftContent,
	actor: Actor,
	now: Date
): Promise<Draft | null> {
	const at = now.toISOString();
	const rows = await db.query(
		`INSERT INTO drafts
		 (channel, title, body, sources, origin, status, created_by, agent_written, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)
		 ON CONFLICT DO NOTHING RETURNING *`,
		[
			content.channel,
			content.title,
			content.body,
			JSON.stringify(content.sources),
			content.origin,
			actor,
			actor === 'agent' ? 1 : 0,
			at,
			at
		]
	);
	return rows[0] ? draftFromRow(rows[0]) : null;
}

// Every write names the revision it was based on and applies only if that is
// still the stored one. Null means somebody else wrote first, or (OR IGNORE)
// another draft took the same origin and channel in between.
//
// Changed text is a new text: whatever was decided about the old one is void.
export async function updateDraftContent(
	db: SqlDatabase,
	based: Pick<Draft, 'id' | 'revision'>,
	content: DraftContent,
	actor: Actor,
	now: Date
): Promise<Draft | null> {
	const rows = await db.query(
		`UPDATE OR IGNORE drafts SET channel = ?, title = ?, body = ?, sources = ?, origin = ?,
		 status = 'draft', decided_at = NULL, updated_at = ?, revision = revision + 1,
		 agent_written = MAX(agent_written, ?)
		 WHERE id = ? AND revision = ? RETURNING *`,
		[
			content.channel,
			content.title,
			content.body,
			JSON.stringify(content.sources),
			content.origin,
			now.toISOString(),
			actor === 'agent' ? 1 : 0,
			based.id,
			based.revision
		]
	);
	return rows[0] ? draftFromRow(rows[0]) : null;
}

export async function setDraftStatus(
	db: SqlDatabase,
	based: Pick<Draft, 'id' | 'revision'>,
	status: DraftStatus,
	postedUrl: string | null,
	now: Date
): Promise<Draft | null> {
	const at = now.toISOString();
	const rows = await db.query(
		`UPDATE drafts SET status = ?, decided_at = ?, posted_url = ?, updated_at = ?,
		 revision = revision + 1
		 WHERE id = ? AND revision = ? RETURNING *`,
		[status, status === 'draft' ? null : at, postedUrl, at, based.id, based.revision]
	);
	return rows[0] ? draftFromRow(rows[0]) : null;
}

export async function draftCounts(db: SqlDatabase): Promise<Record<DraftStatus, number>> {
	const counts: Record<DraftStatus, number> = { draft: 0, approved: 0, posted: 0, rejected: 0 };
	for (const row of await db.query('SELECT status, COUNT(*) AS n FROM drafts GROUP BY status')) {
		const status = text(row, 'status');
		if (Object.hasOwn(counts, status)) counts[status as DraftStatus] = integer(row, 'n');
	}
	return counts;
}

export async function checklistMarks(db: SqlDatabase): Promise<Map<string, ChecklistMark>> {
	const rows = await db.query('SELECT platform, done_hash, done_at FROM checklist');
	return new Map(
		rows.map((row) => [
			text(row, 'platform'),
			{ hash: text(row, 'done_hash'), at: text(row, 'done_at') }
		])
	);
}

export async function markChecklist(
	db: SqlDatabase,
	platform: string,
	hash: string,
	now: Date
): Promise<void> {
	await db.run(
		`INSERT INTO checklist (platform, done_hash, done_at) VALUES (?, ?, ?)
		 ON CONFLICT (platform) DO UPDATE SET done_hash = excluded.done_hash, done_at = excluded.done_at`,
		[platform, hash, now.toISOString()]
	);
}

export async function clearChecklist(db: SqlDatabase, platform: string): Promise<void> {
	await db.run('DELETE FROM checklist WHERE platform = ?', [platform]);
}

export async function saveSyncReport(db: SqlDatabase, report: SyncReport, now: Date): Promise<void> {
	await db.run('INSERT INTO sync_reports (received_at, payload) VALUES (?, ?)', [
		now.toISOString(),
		JSON.stringify(report)
	]);
	await db.run(
		'DELETE FROM sync_reports WHERE id NOT IN (SELECT id FROM sync_reports ORDER BY id DESC LIMIT ?)',
		[KEPT_REPORTS]
	);
}

export async function latestSyncReport(db: SqlDatabase): Promise<StoredReport | null> {
	const rows = await db.query(
		'SELECT received_at, payload FROM sync_reports ORDER BY id DESC LIMIT 1'
	);
	if (!rows[0]) return null;
	// Written by saveSyncReport from a parsed report, so the shape is ours.
	const report = JSON.parse(text(rows[0], 'payload')) as SyncReport;
	return { receivedAt: text(rows[0], 'received_at'), report };
}

export async function saveCvBuild(
	db: SqlDatabase,
	build: Omit<CvBuild, 'reportedAt'>,
	now: Date
): Promise<void> {
	await db.run('INSERT INTO cv_builds (reported_at, ssot_hash, pages, note) VALUES (?, ?, ?, ?)', [
		now.toISOString(),
		build.ssotHash,
		build.pages,
		build.note
	]);
}

export async function latestCvBuild(db: SqlDatabase): Promise<CvBuild | null> {
	const rows = await db.query(
		'SELECT reported_at, ssot_hash, pages, note FROM cv_builds ORDER BY id DESC LIMIT 1'
	);
	const row = rows[0];
	if (!row) return null;
	return {
		reportedAt: text(row, 'reported_at'),
		ssotHash: text(row, 'ssot_hash'),
		pages: integer(row, 'pages'),
		note: text(row, 'note')
	};
}

export async function getSetting(db: SqlDatabase, key: string): Promise<string | null> {
	const rows = await db.query('SELECT value FROM studio_meta WHERE key = ?', [`setting:${key}`]);
	return rows[0] ? text(rows[0], 'value') : null;
}

export async function setSetting(db: SqlDatabase, key: string, value: string): Promise<void> {
	await db.run(
		`INSERT INTO studio_meta (key, value) VALUES (?, ?)
		 ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
		[`setting:${key}`, value]
	);
}
