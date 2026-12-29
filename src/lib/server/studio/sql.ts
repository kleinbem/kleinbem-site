// The slice of a SQL database Brand Studio needs: D1 in the Worker
// (d1.ts), node:sqlite in the tests. Kept free of Cloudflare imports.
export type SqlValue = string | number | null;
export type SqlRow = Readonly<Record<string, SqlValue>>;

export interface SqlDatabase {
	query(sql: string, params?: readonly SqlValue[]): Promise<SqlRow[]>;
	run(sql: string, params?: readonly SqlValue[]): Promise<void>;
}

export type Result<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: string };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = (error: string): Result<never> => ({ ok: false, error });

export function text(row: SqlRow, column: string): string {
	const value = row[column];
	if (typeof value !== 'string') throw new TypeError(`Column ${column} is not text`);
	return value;
}

export function optionalText(row: SqlRow, column: string): string | null {
	const value = row[column];
	if (value === null || value === undefined) return null;
	if (typeof value !== 'string') throw new TypeError(`Column ${column} is not text`);
	return value;
}

export function integer(row: SqlRow, column: string): number {
	const value = row[column];
	if (typeof value !== 'number' || !Number.isInteger(value)) {
		throw new TypeError(`Column ${column} is not an integer`);
	}
	return value;
}
