// Shared look of the Brand Studio pages: which badge a status gets, and the
// form classes. Client-safe: no server imports.
const BADGES: Readonly<Record<string, string>> = {
	// profile sync findings
	ok: 'badge-success',
	updated: 'badge-info',
	skipped: 'badge-muted',
	manual: 'badge-warning',
	drift: 'badge-warning',
	error: 'badge-danger',
	clean: 'badge-success',
	// checklist
	done: 'badge-success',
	stale: 'badge-warning',
	todo: 'badge-muted',
	// drafts
	draft: 'badge-info',
	approved: 'badge-success',
	posted: 'badge-muted',
	rejected: 'badge-danger'
};

export function badgeClass(status: string): string {
	return `badge ${BADGES[status] ?? 'badge-muted'}`;
}

const dateTime = new Intl.DateTimeFormat('en-IE', {
	dateStyle: 'medium',
	timeStyle: 'short',
	timeZone: 'Europe/Dublin'
});

export function formatDateTime(iso: string | null): string {
	return iso === null ? 'never' : dateTime.format(new Date(iso));
}

export const inputClass =
	'w-full rounded border-2 border-outline bg-bg px-3 py-2 text-sm text-fg outline-none transition-colors focus:border-accent';
export const labelClass = 'mb-1 block text-xs font-medium text-muted';
export const primaryButton =
	'inline-flex w-fit items-center rounded-full bg-accent px-5 py-2 text-sm font-medium text-accent-fg transition-[background-color,box-shadow] hover:bg-accent-hover hover:shadow-elevation-1 disabled:opacity-50';
export const quietButton =
	'inline-flex w-fit items-center rounded-full border border-line px-4 py-1.5 text-sm text-fg transition-colors hover:bg-surface-high disabled:opacity-50';
export const cardClass = 'rounded-xl bg-surface p-6 shadow-elevation-1';
