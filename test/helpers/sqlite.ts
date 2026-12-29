// An in-memory SQLite behind the Studio's SqlDatabase port, standing in for D1.
import { DatabaseSync } from 'node:sqlite';
import { ensureSchema } from '../../src/lib/server/studio/schema.ts';
import type { SqlDatabase, SqlRow } from '../../src/lib/server/studio/sql.ts';

export async function memoryDatabase(): Promise<SqlDatabase> {
	const sqlite = new DatabaseSync(':memory:');
	const db: SqlDatabase = {
		async query(sql, params = []) {
			return sqlite.prepare(sql).all(...params) as SqlRow[];
		},
		async run(sql, params = []) {
			sqlite.prepare(sql).run(...params);
		}
	};
	await ensureSchema(db);
	return db;
}
