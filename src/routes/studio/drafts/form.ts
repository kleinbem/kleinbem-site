// The draft form, as the queue's rules expect it (parseDraftContent).
export function draftFromForm(form: FormData): Record<string, unknown> {
	return {
		channel: form.get('channel'),
		title: form.get('title'),
		body: form.get('body'),
		origin: form.get('origin') ?? '',
		// One link per line. A link may hold a space, so lines are not split further.
		sources: String(form.get('sources') ?? '')
			.split(/\r?\n/)
			.map((source) => source.trim())
			.filter((source) => source !== '')
	};
}

// What the user typed, to show again when saving failed.
export function typedValues(form: FormData) {
	const value = (key: string) => String(form.get(key) ?? '');
	return {
		channel: value('channel'),
		title: value('title'),
		body: value('body'),
		origin: value('origin'),
		sources: value('sources')
	};
}

// The revision of the draft the form was rendered from.
export function revisionFromForm(form: FormData): number | null {
	const value = form.get('revision');
	return typeof value === 'string' && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null;
}
