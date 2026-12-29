// Draft queue rules: which channels exist, what a draft may contain, and who
// may move it where. Pure, so the UI, the MCP tools and the tests share it.
import { fail, ok, type Result } from './sql.ts';
import { looksLikePhoneNumber } from './phone.ts';

export const CHANNELS = {
	x: { label: 'X', limit: 280, thread: true },
	linkedin: { label: 'LinkedIn', limit: 3000, thread: false },
	substack: { label: 'Substack', limit: null, thread: false },
	discord: { label: 'Discord', limit: 2000, thread: false }
} as const;

export type Channel = keyof typeof CHANNELS;
export type DraftStatus = 'draft' | 'approved' | 'posted' | 'rejected';
// The agent files and edits drafts. Only the owner decides.
export type Actor = 'owner' | 'agent';
export type DraftAction = 'approve' | 'reject' | 'reopen' | 'post';

export type DraftContent = {
	readonly channel: Channel;
	readonly title: string;
	readonly body: string;
	readonly sources: readonly string[];
	// What the draft answers, e.g. "blog:my-post". Empty for ad-hoc drafts.
	readonly origin: string;
};

export type Draft = DraftContent & {
	readonly id: number;
	readonly status: DraftStatus;
	// Goes up with every write. A write names the revision it was based on, so
	// nobody approves or overwrites text they have not seen.
	readonly revision: number;
	readonly createdBy: Actor;
	// True once an agent has written any of the text, whoever created the draft.
	readonly agentWritten: boolean;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly decidedAt: string | null;
	readonly postedUrl: string | null;
};

export type LintIssue = {
	readonly code:
		| 'gap'
		| 'too-long'
		| 'unsourced-number'
		| 'site-link'
		| 'unknown-source'
		| 'changing-count';
	readonly severity: 'error' | 'warning';
	readonly message: string;
};

export type LintOptions = {
	// While false, drafts should link GitHub and Hugging Face, not the website.
	readonly sitePromotion: boolean;
};

const MAX_TITLE = 200;
const MAX_BODY = 20_000;
const MAX_SOURCES = 20;
const MAX_URL = 500;
const MAX_ORIGIN = 200;
// Hosts where a claim can be checked: code, benchmarks and datasets.
const SOURCE_HOSTS = new Set(['github.com', 'huggingface.co', 'www.kleinbem.dev', 'kleinbem.dev']);
const SITE_HOSTS = new Set(['www.kleinbem.dev', 'kleinbem.dev']);

const URL_PATTERN = /https?:\/\/[^\s<>()]+/g;
const GAP_PATTERN = /\[GAP\b[^\]]*\]/g;
const CHANGING_COUNT_PATTERN =
	/\b\d[\d,.]*\+?\s*(?:stars?|pull requests|PRs|downloads|followers|commits|contributors)\b/i;
// X shortens every link to 23 characters.
const X_URL_LENGTH = 23;

export function isChannel(value: unknown): value is Channel {
	return typeof value === 'string' && Object.hasOwn(CHANNELS, value);
}

function httpsUrl(value: string): URL | null {
	try {
		const url = new URL(value);
		return url.protocol === 'https:' ? url : null;
	} catch {
		return null;
	}
}

// The host of a link found in running text, where a sentence's full stop or
// comma can stick to the URL. Plain http counts: it is still a link to the site.
function linkHost(url: string): string | null {
	try {
		return new URL(url.replace(/[.,;:!?'"]+$/, '')).hostname.replace(/\.$/, '');
	} catch {
		return null;
	}
}

function stringField(raw: Record<string, unknown>, key: string, max: number): Result<string> {
	const value = raw[key] ?? '';
	if (typeof value !== 'string') return fail(`${key} must be a string`);
	const trimmed = value.trim();
	if (trimmed.length > max) return fail(`${key} is longer than ${max} characters`);
	return ok(trimmed);
}

// Validates input from a form or an MCP call before anything is stored.
export function parseDraftContent(raw: unknown): Result<DraftContent> {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		return fail('draft must be an object');
	}
	const input = raw as Record<string, unknown>;
	if (!isChannel(input.channel)) {
		return fail(`channel must be one of: ${Object.keys(CHANNELS).join(', ')}`);
	}
	const title = stringField(input, 'title', MAX_TITLE);
	if (!title.ok) return title;
	if (title.value === '') return fail('title is empty');
	// A browser form sends CRLF; one line break is one character.
	const body = stringField(
		{ body: typeof input.body === 'string' ? input.body.replace(/\r\n?/g, '\n') : input.body },
		'body',
		MAX_BODY
	);
	if (!body.ok) return body;
	// A thread of nothing but separators has no post in it.
	if (body.value === '' || splitPosts(input.channel, body.value).length === 0) {
		return fail('body is empty');
	}
	const origin = stringField(input, 'origin', MAX_ORIGIN);
	if (!origin.ok) return origin;

	const rawSources = input.sources ?? [];
	if (!Array.isArray(rawSources) || rawSources.length > MAX_SOURCES) {
		return fail(`sources must be a list of at most ${MAX_SOURCES} URLs`);
	}
	const sources: string[] = [];
	for (const source of rawSources) {
		if (typeof source !== 'string' || source.length > MAX_URL || !httpsUrl(source.trim())) {
			return fail(`source is not an https URL: ${String(source).slice(0, 80)}`);
		}
		if (!sources.includes(source.trim())) sources.push(source.trim());
	}

	// Private contact data never reaches the database, in any stored field.
	if (looksLikePhoneNumber([title.value, body.value, origin.value, ...sources])) {
		return fail('draft looks like it contains a phone number');
	}
	return ok({
		channel: input.channel,
		title: title.value,
		body: body.value,
		sources,
		origin: origin.value
	});
}

// An X thread is one draft: posts are separated by a line holding only "---".
export function splitPosts(channel: Channel, body: string): string[] {
	if (!CHANNELS[channel].thread) return [body.trim()];
	return body
		.split(/^\s*---\s*$/m)
		.map((post) => post.trim())
		.filter((post) => post !== '');
}

// An estimate of X's count (twitter-text configuration v3); its composer has
// the last word. Latin text is 1 per character, most other scripts 2, an
// emoji 2 however many code points it has, a link 23 whatever its length.
const X_SINGLE_WEIGHT: readonly (readonly [number, number])[] = [
	[0, 4351],
	[8192, 8205],
	[8208, 8223],
	[8242, 8247]
];
const X_EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
// X also links a bare domain: always for the generic endings, and for the
// two-letter ones when a path follows. Common endings, not X's whole list.
const X_LINK =
	/https?:\/\/[^\s<>()]+|(?<![\w@./-])(?:[a-z0-9-]+\.)+(?:(?:com|org|net|dev|app|info|xyz|tech|cloud)(?![\w-])(?:\/[^\s<>()]*)?|(?:io|ai|co|me|sh|ie|de|uk|eu)\/[^\s<>()]*)/gi;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function xWeightedLength(text: string): number {
	let total = 0;
	for (const { segment } of graphemes.segment(text.normalize('NFC'))) {
		if (X_EMOJI.test(segment)) {
			total += 2;
			continue;
		}
		for (const char of segment) {
			const code = char.codePointAt(0) ?? 0;
			total += X_SINGLE_WEIGHT.some(([from, to]) => code >= from && code <= to) ? 1 : 2;
		}
	}
	return total;
}

function xLinkLength(link: string): number {
	// A host without a dot (localhost) is not a link to X: it counts as typed.
	const host = /^https?:\/\/([^/:?#]+)/i.exec(link)?.[1];
	return host !== undefined && !host.includes('.') ? xWeightedLength(link) : X_URL_LENGTH;
}

function xPostLength(post: string): number {
	let total = 0;
	let rest = 0;
	for (const match of post.matchAll(X_LINK)) {
		// A full stop or comma after a link belongs to the sentence.
		const link = match[0].replace(/[.,;:!?'"]+$/, '');
		total += xWeightedLength(post.slice(rest, match.index)) + xLinkLength(link);
		rest = match.index + link.length;
	}
	return total + xWeightedLength(post.slice(rest));
}

export function postLength(channel: Channel, post: string): number {
	return channel === 'x' ? xPostLength(post) : [...post].length;
}

export function lintDraft(
	draft: Pick<Draft, 'channel' | 'body' | 'sources' | 'agentWritten'>,
	options: LintOptions
): LintIssue[] {
	const issues: LintIssue[] = [];
	const { limit, label } = CHANNELS[draft.channel];

	const gaps = draft.body.match(GAP_PATTERN) ?? [];
	if (gaps.length > 0) {
		issues.push({
			code: 'gap',
			severity: 'error',
			message: `${gaps.length} open [GAP] marker(s): fill in or remove before approving`
		});
	}

	if (limit !== null) {
		splitPosts(draft.channel, draft.body).forEach((post, index) => {
			const length = postLength(draft.channel, post);
			if (length > limit) {
				issues.push({
					code: 'too-long',
					severity: 'error',
					message: `${label} post ${index + 1} is ${length} characters, limit ${limit}`
				});
			}
		});
	}

	const urls = draft.body.match(URL_PATTERN) ?? [];
	const prose = draft.body.replace(URL_PATTERN, ' ').replace(GAP_PATTERN, ' ');
	if (/\d/.test(prose) && draft.sources.length === 0) {
		issues.push({
			code: 'unsourced-number',
			// An agent must prove its numbers; the owner is only reminded.
			severity: draft.agentWritten ? 'error' : 'warning',
			message: 'The text has numbers but no source link to check them against'
		});
	}

	for (const source of draft.sources) {
		const host = httpsUrl(source)?.hostname;
		if (host === undefined || !SOURCE_HOSTS.has(host)) {
			issues.push({
				code: 'unknown-source',
				severity: 'warning',
				message: `Source is not a repo, benchmark or dataset link: ${source}`
			});
		}
	}

	if (!options.sitePromotion && urls.some((url) => SITE_HOSTS.has(linkHost(url) ?? ''))) {
		issues.push({
			code: 'site-link',
			severity: 'warning',
			message: 'Links kleinbem.dev while site promotion is off: prefer GitHub or Hugging Face'
		});
	}

	if (CHANGING_COUNT_PATTERN.test(prose)) {
		issues.push({
			code: 'changing-count',
			severity: 'warning',
			message: 'Mentions a count that changes daily (stars, PRs, downloads): keep copy evergreen'
		});
	}
	return issues;
}

export function hasLintErrors(issues: readonly LintIssue[]): boolean {
	return issues.some((issue) => issue.severity === 'error');
}

// The agent may only touch text that nobody has decided on yet.
export function canEdit(status: DraftStatus, actor: Actor): boolean {
	if (status === 'posted') return false;
	return actor === 'owner' || status === 'draft';
}

const NEXT_STATUS: Record<DraftAction, { from: readonly DraftStatus[]; to: DraftStatus }> = {
	approve: { from: ['draft'], to: 'approved' },
	reject: { from: ['draft', 'approved'], to: 'rejected' },
	reopen: { from: ['approved', 'rejected'], to: 'draft' },
	post: { from: ['approved'], to: 'posted' }
};

export function nextStatus(
	draft: Pick<Draft, 'status'>,
	action: DraftAction,
	actor: Actor,
	issues: readonly LintIssue[]
): Result<DraftStatus> {
	if (actor !== 'owner') return fail('only the owner decides on drafts');
	const rule = NEXT_STATUS[action];
	if (!rule.from.includes(draft.status)) {
		return fail(`cannot ${action} a draft that is ${draft.status}`);
	}
	if (action === 'approve' && hasLintErrors(issues)) {
		return fail('fix the lint errors before approving');
	}
	return ok(rule.to);
}

// An https link to the finished post, or nothing.
export function parsePostedUrl(raw: unknown): Result<string | null> {
	if (raw === undefined || raw === null || raw === '') return ok(null);
	if (typeof raw !== 'string' || raw.length > MAX_URL || !httpsUrl(raw.trim())) {
		return fail('posted URL must be an https link');
	}
	return ok(raw.trim());
}
