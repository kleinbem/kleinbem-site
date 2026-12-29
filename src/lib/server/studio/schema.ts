import type { SqlDatabase } from './sql.ts';

// The Worker migrates its own database, so CI needs no D1 rights. Two
// requests can run the same step at once: every statement must be safe to
// repeat (IF NOT EXISTS). Append steps, never edit one that has shipped.
const MIGRATIONS: readonly (readonly string[])[] = [
	[
		`CREATE TABLE IF NOT EXISTS drafts (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			channel TEXT NOT NULL,
			title TEXT NOT NULL,
			body TEXT NOT NULL,
			sources TEXT NOT NULL,
			origin TEXT NOT NULL,
			status TEXT NOT NULL,
			created_by TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			decided_at TEXT,
			posted_url TEXT,
			revision INTEGER NOT NULL DEFAULT 1,
			agent_written INTEGER NOT NULL DEFAULT 0
		)`,
		'CREATE INDEX IF NOT EXISTS drafts_by_status ON drafts (status, id)',
		// One draft per origin and channel, however many callers file at once.
		`CREATE UNIQUE INDEX IF NOT EXISTS drafts_one_per_origin
			ON drafts (origin, channel) WHERE origin <> ''`,
		`CREATE TABLE IF NOT EXISTS checklist (
			platform TEXT PRIMARY KEY,
			done_hash TEXT NOT NULL,
			done_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS sync_reports (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			received_at TEXT NOT NULL,
			payload TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS cv_builds (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			reported_at TEXT NOT NULL,
			ssot_hash TEXT NOT NULL,
			pages INTEGER NOT NULL,
			note TEXT NOT NULL
		)`
	]
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export async function ensureSchema(db: SqlDatabase): Promise<void> {
	await db.run(
		'CREATE TABLE IF NOT EXISTS studio_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)'
	);
	const rows = await db.query("SELECT value FROM studio_meta WHERE key = 'schema_version'");
	const applied = Number(rows[0]?.value ?? 0);
	for (let step = applied; step < MIGRATIONS.length; step += 1) {
		for (const statement of MIGRATIONS[step] ?? []) await db.run(statement);
		await db.run(
			`INSERT INTO studio_meta (key, value) VALUES ('schema_version', ?)
			 ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
			[String(step + 1)]
		);
	}
}
