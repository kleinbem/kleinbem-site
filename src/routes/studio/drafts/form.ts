// The draft form, as the queue's rules expect it (parseDraftContent).
export function draftFromForm(form: FormData): Record<string, unknown> {
	return {
		channel: form.get('channel'),
		title: form.get('title'),
		body: form.get('body'),
		origin: form.get('origin') ?? '',
		// One link per line in the form.
		sources: String(form.get('sources') ?? '')
			.split(/\s+/)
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
