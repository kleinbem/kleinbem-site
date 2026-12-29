import type { SqlDatabase, SqlRow } from './sql.ts';

export function d1Database(db: D1Database): SqlDatabase {
	return {
		async query(sql, params = []) {
			const { results } = await db
				.prepare(sql)
				.bind(...params)
				.all<SqlRow>();
			return results;
		},
		async run(sql, params = []) {
			await db
				.prepare(sql)
				.bind(...params)
				.run();
		}
	};
}
