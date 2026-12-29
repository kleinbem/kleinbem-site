import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SignJWT } from 'jose';
import { brandPlatforms } from '../src/lib/data/brand.ts';
import {
	isAgentToken,
	isStaff,
	studioAccess,
	studioArea
} from '../src/lib/server/studio/access.ts';
import { readTextLimited } from '../src/lib/server/body.ts';
import {
	checklistEntries,
	checklistPlatforms,
	copyHash,
	CV_INPUT_NAMES
} from '../src/lib/server/studio/checklist.ts';
import {
	canEdit,
	lintDraft,
	nextStatus,
	parseDraftContent,
	postLength,
	splitPosts,
	type Actor,
	type DraftAction,
	type LintIssue
} from '../src/lib/server/studio/drafts.ts';
import { callStudioTool, STUDIO_TOOLS } from '../src/lib/server/studio/mcp-tools.ts';
import {
	MAX_REPORT_BODY_BYTES,
	parseSyncReport,
	syncNotes
} from '../src/lib/server/studio/report.ts';
import { looksLikePhoneNumber } from '../src/lib/server/studio/phone.ts';
import { buildSpaces, otherPlaces } from '../src/lib/server/studio/spaces.ts';
import { ensureSchema, SCHEMA_VERSION } from '../src/lib/server/studio/schema.ts';
import type { SqlDatabase } from '../src/lib/server/studio/sql.ts';
import { draftFromForm, revisionFromForm } from '../src/routes/studio/drafts/form.ts';
import {
	decideDraft,
	DRAFT_CHANGED,
	editDraft,
	fileDraft,
	loadSettings,
	overview,
	saveSettings
} from '../src/lib/server/studio/service.ts';
import {
	checklistMarks,
	clearChecklist,
	getDraft,
	latestSyncReport,
	listDrafts,
	markChecklist,
	saveSyncReport
} from '../src/lib/server/studio/store.ts';
import { memoryDatabase } from './helpers/sqlite.ts';

const NOW = new Date('2026-12-29T09:00:00Z');
const LATER = new Date('2026-12-29T10:00:00Z');
const SECRET = 'test-session-secret';
const PROMOTION_OFF = { sitePromotion: false };

const linkedinPost = {
	channel: 'linkedin',
	title: 'Distill launch',
	body: 'Strict pass rate went from 1/50 to 18/50.',
	sources: ['https://huggingface.co/datasets/kleinbem/mesh-moa-distill-v0'],
	origin: 'blog:mesh-distill-plugin-orin-nano'
};

// Decides on whatever revision is stored, as a freshly loaded page would.
async function decide(
	db: SqlDatabase,
	actor: Actor,
	id: number,
	action: DraftAction,
	now: Date,
	postedUrl?: unknown
) {
	const draft = await getDraft(db, id);
	return decideDraft(db, actor, id, action, now, { revision: draft?.revision ?? 0, postedUrl });
}

// Edits on top of whatever revision is stored, unless told which one was read.
async function edit(
	db: SqlDatabase,
	actor: Actor,
	id: number,
	raw: unknown,
	now: Date,
	basedOn?: number
) {
	const draft = await getDraft(db, id);
	return editDraft(db, actor, id, raw, now, basedOn ?? draft?.revision ?? 0);
}

function codes(issues: readonly LintIssue[]): string[] {
	return issues.map((issue) => `${issue.severity}:${issue.code}`);
}

async function sessionCookie(claims: Record<string, unknown>, secret = SECRET): Promise<string> {
	return new SignJWT(claims)
		.setProtectedHeader({ alg: 'HS256' })
		.setIssuedAt()
		.setExpirationTime('1h')
		.sign(new TextEncoder().encode(secret));
}

// --- access ---

test('studioArea separates pages, the API and everything else', () => {
	assert.equal(studioArea('/studio'), 'page');
	assert.equal(studioArea('/studio/drafts/3'), 'page');
	assert.equal(studioArea('/api/studio/mcp'), 'api');
	assert.equal(studioArea('/studios'), null);
	assert.equal(studioArea('/api/mcp'), null);
	assert.equal(studioArea('/blog/studio'), null);
});

test('isStaff needs the staff group in a real list', () => {
	assert.equal(isStaff(['visitors', 'staff']), true);
	assert.equal(isStaff(['visitors']), false);
	assert.equal(isStaff('staff'), false);
	assert.equal(isStaff(undefined), false);
});

const SECRETS = { sessionSecret: SECRET, agentToken: 's3cret' };
const page = (cookie: string | undefined) =>
	studioAccess('page', { authorization: null, sessionCookie: cookie }, SECRETS);

test('a staff session opens the pages; a signed-in visitor is denied', async () => {
	const staff = await sessionCookie({ sub: '7', name: 'Martin', staff: true });
	const visitor = await sessionCookie({ sub: '9', name: 'Visitor', staff: false });
	assert.deepEqual(await page(staff), {
		kind: 'allow',
		actor: { kind: 'owner', name: 'Martin' }
	});
	assert.deepEqual(await page(visitor), { kind: 'deny' });
});

test('no session, an old session or a broken one is sent to sign in', async () => {
	const legacy = await sessionCookie({ sub: '7', name: 'Martin' });
	assert.deepEqual(await page(undefined), { kind: 'login' });
	assert.deepEqual(await page(legacy), { kind: 'login' });
	assert.deepEqual(await page('not-a-jwt'), { kind: 'login' });
});

test('a staff claim signed with another key, or the string "true", opens nothing', async () => {
	const forged = await sessionCookie({ sub: '7', staff: true }, 'attacker-secret');
	const stringly = await sessionCookie({ sub: '7', staff: 'true' });
	assert.deepEqual(await page(forged), { kind: 'login' });
	assert.deepEqual(await page(stringly), { kind: 'login' });
});

test('the agent token must match exactly, and an unset token admits nobody', async () => {
	assert.equal(await isAgentToken('Bearer s3cret', 's3cret'), true);
	assert.equal(await isAgentToken('Bearer s3cret ', 's3cret'), false);
	assert.equal(await isAgentToken('Bearer s3cre', 's3cret'), false);
	assert.equal(await isAgentToken('s3cret', 's3cret'), false);
	assert.equal(await isAgentToken(null, 's3cret'), false);
	assert.equal(await isAgentToken('Bearer ', ''), false);
	assert.equal(await isAgentToken('Bearer undefined', undefined), false);
});

test('the token opens the API only, the session the pages only', async () => {
	const staff = await sessionCookie({ sub: '7', name: 'Martin', staff: true });
	const token = { authorization: 'Bearer s3cret', sessionCookie: undefined };
	const session = { authorization: null, sessionCookie: staff };
	assert.deepEqual(await studioAccess('api', token, SECRETS), {
		kind: 'allow',
		actor: { kind: 'agent' }
	});
	assert.deepEqual(await studioAccess('page', token, SECRETS), { kind: 'login' });
	assert.deepEqual(await studioAccess('api', session, SECRETS), { kind: 'deny' });
	assert.deepEqual(
		await studioAccess('api', token, { sessionSecret: SECRET, agentToken: undefined }),
		{ kind: 'deny' }
	);
});

// --- draft rules ---

test('parseDraftContent trims, dedupes sources and rejects bad input', () => {
	const parsed = parseDraftContent({
		...linkedinPost,
		title: '  Distill launch ',
		sources: [linkedinPost.sources[0], linkedinPost.sources[0]]
	});
	assert.ok(parsed.ok);
	assert.equal(parsed.value.title, 'Distill launch');
	assert.equal(parsed.value.sources.length, 1);

	for (const [bad, reason] of [
		[{ ...linkedinPost, channel: 'mastodon' }, /channel must be one of/],
		[{ ...linkedinPost, title: ' ' }, /title is empty/],
		[{ ...linkedinPost, body: '' }, /body is empty/],
		[{ ...linkedinPost, sources: ['http://github.com/kleinbem'] }, /not an https URL/],
		[{ ...linkedinPost, sources: 'https://github.com' }, /sources must be a list/],
		[{ ...linkedinPost, body: 'x'.repeat(20_001) }, /body is longer/],
		[null, /must be an object/]
	] as const) {
		const result = parseDraftContent(bad);
		assert.ok(!result.ok, JSON.stringify(bad)?.slice(0, 60));
		assert.match(result.error, reason);
	}
});

test('an X thread of only separators has no post and is refused', () => {
	for (const body of ['---', '---\n---', ' --- \n\n---\n']) {
		const result = parseDraftContent({ ...linkedinPost, channel: 'x', body });
		assert.ok(!result.ok, JSON.stringify(body));
		assert.match(result.error, /body is empty/);
	}
	// On a channel without threads the same text is an ordinary post.
	assert.ok(parseDraftContent({ ...linkedinPost, body: '---' }).ok);
});

test('a draft with a phone number is refused before it reaches the database', () => {
	const result = parseDraftContent({ ...linkedinPost, body: 'Call me on +353 21 123 4567.' });
	assert.ok(!result.ok);
	assert.match(result.error, /phone number/);
	// Benchmark figures are not phone numbers.
	assert.ok(parseDraftContent({ ...linkedinPost, body: 'Latency 1.77x lower (+28%), 2.53 GiB.' }).ok);
});

test('X threads split on --- lines and count links as 23 characters', () => {
	const body = 'First post https://github.com/kleinbem/layerstream-plugin\n---\nSecond post\n\n---\n';
	assert.deepEqual(splitPosts('x', body), [
		'First post https://github.com/kleinbem/layerstream-plugin',
		'Second post'
	]);
	assert.equal(postLength('x', 'First post https://github.com/kleinbem/layerstream-plugin'), 11 + 23);
	// LinkedIn has no threads and counts links in full.
	assert.equal(splitPosts('linkedin', 'a\n---\nb').length, 1);
	assert.equal(postLength('linkedin', 'x https://github.com/kleinbem'), 29);
});

test('lint blocks an over-long X post and names which one', () => {
	const body = `short\n---\n${'a'.repeat(281)}`;
	const issues = lintDraft({ channel: 'x', body, sources: [], agentWritten: false }, PROMOTION_OFF);
	assert.deepEqual(codes(issues), ['error:too-long']);
	assert.match(issues[0]?.message ?? '', /post 2 is 281 characters, limit 280/);
	const fits = lintDraft(
		{ channel: 'x', body: 'a'.repeat(280), sources: [], agentWritten: false },
		PROMOTION_OFF
	);
	assert.deepEqual(codes(fits), []);
});

test('lint blocks an open [GAP] marker', () => {
	const issues = lintDraft(
		{ channel: 'discord', body: 'Released [GAP: version] today.', sources: [], agentWritten: false },
		PROMOTION_OFF
	);
	assert.deepEqual(codes(issues), ['error:gap']);
});

test('numbers without a source block the agent and only warn the owner', () => {
	const draft = { channel: 'linkedin', body: 'Pass rate rose to 18/50.', sources: [] } as const;
	assert.deepEqual(codes(lintDraft({ ...draft, agentWritten: true }, PROMOTION_OFF)), [
		'error:unsourced-number'
	]);
	assert.deepEqual(codes(lintDraft({ ...draft, agentWritten: false }, PROMOTION_OFF)), [
		'warning:unsourced-number'
	]);
	// Digits inside a link are not a claim.
	assert.deepEqual(
		codes(
			lintDraft(
				{ channel: 'linkedin', body: 'See https://github.com/Mesh-LLM/mesh-llm/pull/3298', sources: [], agentWritten: true },
				PROMOTION_OFF
			)
		),
		[]
	);
});

test('lint warns on site links only while promotion is off', () => {
	const draft = {
		channel: 'discord',
		body: 'Write-up: https://www.kleinbem.dev/blog/a',
		sources: [],
		agentWritten: false
	} as const;
	assert.deepEqual(codes(lintDraft(draft, { sitePromotion: false })), ['warning:site-link']);
	assert.deepEqual(codes(lintDraft(draft, { sitePromotion: true })), []);
	// Plain http, or a sentence's punctuation stuck to the link, is still the site.
	for (const body of [
		'http://kleinbem.dev/blog/a',
		'Read https://www.kleinbem.dev/blog/a.',
		'On https://kleinbem.dev, and elsewhere',
		'https://kleinbem.dev./blog'
	]) {
		assert.deepEqual(codes(lintDraft({ ...draft, body }, { sitePromotion: false })), [
			'warning:site-link'
		]);
	}
	// A lookalike host is not the site.
	assert.deepEqual(
		codes(lintDraft({ ...draft, body: 'https://kleinbem.dev.example.org/x' }, { sitePromotion: false })),
		[]
	);
});

test('lint warns on unverifiable sources and daily-changing counts', () => {
	const issues = lintDraft(
		{
			channel: 'linkedin',
			body: 'Now at 1,200 stars.',
			sources: ['https://example.org/claim'],
			agentWritten: false
		},
		PROMOTION_OFF
	);
	assert.deepEqual(codes(issues), ['warning:unknown-source', 'warning:changing-count']);
});

test('only the owner decides, and only along the allowed path', () => {
	const none: LintIssue[] = [];
	assert.deepEqual(nextStatus({ status: 'draft' }, 'approve', 'owner', none), {
		ok: true,
		value: 'approved'
	});
	assert.deepEqual(nextStatus({ status: 'approved' }, 'post', 'owner', none), {
		ok: true,
		value: 'posted'
	});
	for (const action of ['approve', 'reject', 'reopen', 'post'] as const) {
		const result = nextStatus({ status: 'draft' }, action, 'agent', none);
		assert.ok(!result.ok, action);
		assert.match(result.error, /only the owner/);
	}
	// Posting skips nothing: an unapproved draft cannot be marked posted.
	assert.ok(!nextStatus({ status: 'draft' }, 'post', 'owner', none).ok);
	assert.ok(!nextStatus({ status: 'posted' }, 'reopen', 'owner', none).ok);
	assert.ok(!nextStatus({ status: 'rejected' }, 'approve', 'owner', none).ok);
});

test('a lint error blocks approval, a warning does not', () => {
	const error: LintIssue = { code: 'gap', severity: 'error', message: 'x' };
	const warning: LintIssue = { code: 'site-link', severity: 'warning', message: 'x' };
	assert.ok(!nextStatus({ status: 'draft' }, 'approve', 'owner', [error]).ok);
	assert.ok(nextStatus({ status: 'draft' }, 'approve', 'owner', [warning]).ok);
	// Rejecting needs no clean lint.
	assert.ok(nextStatus({ status: 'draft' }, 'reject', 'owner', [error]).ok);
});

test('the agent may edit only undecided drafts; nobody edits a posted one', () => {
	assert.equal(canEdit('draft', 'agent'), true);
	assert.equal(canEdit('approved', 'agent'), false);
	assert.equal(canEdit('rejected', 'agent'), false);
	assert.equal(canEdit('approved', 'owner'), true);
	assert.equal(canEdit('posted', 'owner'), false);
});

test('the phone check knows the common ways a number is written', () => {
	for (const text of [
		'Call 021 123 4567 after six.',
		'Mobile: 087-123-4567',
		'Office (01) 234 5678.',
		'0871234567',
		'07911123456',
		'tel:0871234567',
		'087.123.4567',
		'087 123 45 67',
		'0171 12 34 567',
		'089/1234567',
		'00353 87 1234567',
		'00 353 87 123 4567',
		'(555) 123-4567',
		'555-123-4567',
		'1-555-123-4567',
		'+353 (0)87 123 4567',
		'+353871234567',
		'+353‑87‑123‑4567',
		'ring me on +44 20 7946 0958 tomorrow',
		'https://github.com/kleinbem?tel=+353211234567'
	]) {
		assert.ok(looksLikePhoneNumber(['a title', text]), text);
	}
});

test('the phone check leaves technical text and links alone', () => {
	for (const text of [
		'Strict pass rate 18/50 on 2026-12-29, up from 1/50.',
		'Decode throughput +28% on a 235B model; 0.5 s to first token.',
		'Tested on 8 GB, 16 GB and 1024 512 2048 token windows.',
		'Layer 00 1024 4096 dims.',
		'ports 08080 443 8443',
		'Top-1: 075 100 200',
		'2 000 000 000 parameters',
		'hidden sizes 256 512 1024',
		'Throughput +12.5 (2026-12-01 run)',
		'Merged (+3) 2026-12-03.',
		'Contributors +12 (2024-2025).',
		'C++17 (2017-12-01 standard)',
		'UTC+1 2026-12-29',
		'v1.2.3+20241215120000',
		'Bench +5\n2026-12-15 results',
		'released 08.12.2026 and 01/02/2026',
		'commit 1234567890123456789012345678901234567890',
		'model-00001-of-00002.safetensors',
		'https://huggingface.co/datasets/kleinbem/bench/blob/main/results-0125-123456.json',
		'https://huggingface.co/datasets/kleinbem/bench/blob/main/logs/01-123456789.log',
		'https://github.com/org/repo/releases/tag/v1.2.3+20241215.1',
		'https://github.com/search?q=mesh+3195+2026-12-01',
		'https://github.com/kleinbem/kleinbem-site/actions/runs/16234567890/job/45678901234'
	]) {
		assert.ok(!looksLikePhoneNumber([text]), text);
	}
	// One field never completes a number begun in another.
	assert.ok(!looksLikePhoneNumber(['Bench +353', '87 123 4567 tokens']));
});

test('a draft with a phone number in any stored field is refused', () => {
	for (const bad of [
		{ ...linkedinPost, title: 'Call 087 123 4567' },
		{ ...linkedinPost, body: 'Mobile: 087-123-4567' },
		{ ...linkedinPost, origin: 'contact:+353 21 123 4567' },
		{ ...linkedinPost, sources: ['https://github.com/kleinbem?tel=+353211234567'] }
	]) {
		const result = parseDraftContent(bad);
		assert.ok(!result.ok, JSON.stringify(bad).slice(0, 90));
		assert.match(result.error, /phone number/);
	}
	const withIds = parseDraftContent({
		...linkedinPost,
		sources: ['https://huggingface.co/datasets/kleinbem/bench/blob/main/results-0125-123456.json']
	});
	assert.ok(withIds.ok);
});

test('X length follows links, bare domains and emoji as X counts them', () => {
	// The comma belongs to the sentence, not to the link.
	assert.equal(postLength('x', 'see https://github.com/a, ok'), 4 + 23 + 4);
	assert.equal(postLength('x', 'Read https://github.com/kleinbem/x.'), 5 + 23 + 1);
	// A bare domain is a link too.
	assert.equal(postLength('x', 'kleinbem.dev'), 23);
	assert.equal(postLength('x', 'at github.com/kleinbem/x now'), 3 + 23 + 4);
	assert.equal(postLength('x', 'on kleinbem.github.io/notes'), 3 + 23);
	// A file name or an address is not.
	assert.equal(postLength('x', 'see main.rs and flake.nix'), 25);
	assert.equal(postLength('x', 'mail me@example.com'), 19);
	// localhost is not linked, so it counts as typed.
	assert.equal(postLength('x', 'http://localhost:11434/v1/chat/completions'), 42);
	assert.equal(postLength('x', '🇮🇪'), 2);
	assert.equal(postLength('x', '1️⃣'), 2);
});

test('a form body with CRLF line breaks is stored with plain ones', () => {
	const parsed = parseDraftContent({ ...linkedinPost, channel: 'x', body: 'one\r\ntwo\r\n---\r\nthree' });
	assert.ok(parsed.ok);
	assert.equal(parsed.value.body, 'one\ntwo\n---\nthree');
	assert.deepEqual(splitPosts('x', parsed.value.body), ['one\ntwo', 'three']);
});

test('text split across chunks in the middle of a character is read whole', async () => {
	const bytes = new TextEncoder().encode('a€😀b');
	const chunked = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
			controller.close();
		}
	});
	const request = new Request('https://studio.invalid/', {
		method: 'POST',
		body: chunked,
		duplex: 'half'
	} as RequestInit);
	assert.equal(await readTextLimited(request, bytes.length), 'a€😀b');
});

test('X length is weighted: CJK and emoji count double', () => {
	assert.equal(postLength('x', 'café'), 4);
	assert.equal(postLength('x', '界'.repeat(141)), 282);
	assert.equal(postLength('x', 'ok 👍'), 5);
	// A family emoji is one emoji, however many code points it is made of.
	assert.equal(postLength('x', '👨‍👩‍👧‍👦'), 2);
	const issues = lintDraft(
		{ channel: 'x', body: '界'.repeat(141), sources: [], agentWritten: false },
		PROMOTION_OFF
	);
	assert.deepEqual(codes(issues), ['error:too-long']);
	// Other channels count characters.
	assert.equal(postLength('linkedin', '界'.repeat(141)), 141);
});

test('the source field is one link per line, and a link may hold a space', () => {
	const form = new FormData();
	form.set('channel', 'linkedin');
	form.set('title', 'T');
	form.set('body', 'Body');
	form.set(
		'sources',
		' https://github.com/kleinbem/kleinbem-site/issues?q=brand studio \r\n\nhttps://huggingface.co/kleinbem\n'
	);
	const raw = draftFromForm(form);
	assert.deepEqual(raw.sources, [
		'https://github.com/kleinbem/kleinbem-site/issues?q=brand studio',
		'https://huggingface.co/kleinbem'
	]);
	assert.ok(parseDraftContent(raw).ok);
});

test('the form revision must be a positive whole number', () => {
	const form = new FormData();
	assert.equal(revisionFromForm(form), null);
	for (const [value, expected] of [
		['3', 3],
		['0', null],
		['-1', null],
		['1.5', null],
		['abc', null]
	] as const) {
		form.set('revision', value);
		assert.equal(revisionFromForm(form), expected, value);
	}
});

test('a request body is cut off at the byte limit', async () => {
	const post = (body: BodyInit, headers: Record<string, string> = {}) =>
		new Request('https://studio.invalid/', { method: 'POST', body, headers });
	assert.equal(await readTextLimited(post('héllo'), 6), 'héllo');
	// 6 characters, 7 bytes: the limit is in bytes.
	assert.equal(await readTextLimited(post('héllo!'), 6), null);
	assert.equal(await readTextLimited(post('x', { 'content-length': '999' }), 6), null);
	assert.equal(await readTextLimited(new Request('https://studio.invalid/'), 6), '');

	// A stream of unknown length is abandoned once it is over the limit.
	let pulled = 0;
	const endless = new ReadableStream<Uint8Array>({
		pull(controller) {
			pulled += 1;
			controller.enqueue(new Uint8Array(1024));
		}
	});
	const streamed = new Request('https://studio.invalid/', {
		method: 'POST',
		body: endless,
		duplex: 'half'
	} as RequestInit);
	assert.equal(await readTextLimited(streamed, 4096), null);
	assert.ok(pulled < 20, `read ${pulled} chunks`);
});

test('the CV hash covers exactly what the CV builder reads', () => {
	const builder = readFileSync(
		new URL('../scripts/build_cv_lib/ssot.py', import.meta.url),
		'utf8'
	);
	const read = /JSON\.stringify\(\{ ([a-z, ]+) \}\)/.exec(builder)?.[1]?.split(', ');
	assert.ok(read, "could not find the builder's input list");
	assert.deepEqual([...CV_INPUT_NAMES].sort(), [...read].sort());
});

// --- storage and use cases ---

test('ensureSchema is safe to run twice', async () => {
	const db = await memoryDatabase();
	await ensureSchema(db);
	const rows = await db.query("SELECT value FROM studio_meta WHERE key = 'schema_version'");
	assert.equal(rows[0]?.value, String(SCHEMA_VERSION));
});

test('filing twice for the same origin and channel keeps one draft', async () => {
	const db = await memoryDatabase();
	const first = await fileDraft(db, 'agent', linkedinPost, NOW);
	const again = await fileDraft(db, 'agent', { ...linkedinPost, body: 'Different text 2.' }, LATER);
	const other = await fileDraft(db, 'agent', { ...linkedinPost, channel: 'discord' }, LATER);
	assert.ok(first.ok && again.ok && other.ok);
	assert.equal(first.value.created, true);
	assert.equal(again.value.created, false);
	assert.equal(again.value.draft.id, first.value.draft.id);
	assert.equal(again.value.draft.body, linkedinPost.body);
	assert.equal(other.value.created, true);
	assert.notEqual(other.value.draft.id, first.value.draft.id);
});

test('approve, then post with a link; the stored draft follows', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'agent', linkedinPost, NOW);
	assert.ok(filed.ok);
	const { id } = filed.value.draft;

	const byAgent = await decide(db, 'agent', id, 'approve', LATER);
	assert.ok(!byAgent.ok);
	assert.equal((await getDraft(db, id))?.status, 'draft');

	const approved = await decide(db, 'owner', id, 'approve', LATER);
	assert.ok(approved.ok);
	assert.equal(approved.value.status, 'approved');
	assert.equal(approved.value.decidedAt, LATER.toISOString());

	const badUrl = await decide(db, 'owner', id, 'post', LATER, 'javascript:alert(1)');
	assert.ok(!badUrl.ok);
	const posted = await decide(db, 'owner', id, 'post', LATER, 'https://www.linkedin.com/posts/x');
	assert.ok(posted.ok);
	assert.equal(posted.value.status, 'posted');
	assert.equal(posted.value.postedUrl, 'https://www.linkedin.com/posts/x');
});

test('an agent draft with an unsourced number cannot be approved until it has a source', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'agent', { ...linkedinPost, sources: [], origin: '' }, NOW);
	assert.ok(filed.ok);
	assert.deepEqual(codes(filed.value.issues), ['error:unsourced-number']);
	const { id } = filed.value.draft;
	assert.ok(!(await decide(db, 'owner', id, 'approve', LATER)).ok);

	const fixed = await edit(db, 'agent', id, { ...linkedinPost, origin: '' }, LATER);
	assert.ok(fixed.ok);
	assert.deepEqual(codes(fixed.value.issues), []);
	assert.ok((await decide(db, 'owner', id, 'approve', LATER)).ok);
});

test('editing an approved draft voids the approval, and the agent cannot do it', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'agent', linkedinPost, NOW);
	assert.ok(filed.ok);
	const { id } = filed.value.draft;
	assert.ok((await decide(db, 'owner', id, 'approve', NOW)).ok);

	const byAgent = await edit(db, 'agent', id, { ...linkedinPost, body: 'Sneaky 99.' }, LATER);
	assert.ok(!byAgent.ok);
	assert.equal((await getDraft(db, id))?.body, linkedinPost.body);

	const byOwner = await edit(db, 'owner', id, { ...linkedinPost, body: 'Reworded 18/50.' }, LATER);
	assert.ok(byOwner.ok);
	assert.equal(byOwner.value.draft.status, 'draft');
	assert.equal(byOwner.value.draft.decidedAt, null);
	assert.ok(!(await edit(db, 'owner', 999, linkedinPost, LATER)).ok);
});

test('two callers filing the same origin and channel at once get one draft', async () => {
	const db = await memoryDatabase();
	const [a, b] = await Promise.all([
		fileDraft(db, 'agent', linkedinPost, NOW),
		fileDraft(db, 'agent', linkedinPost, NOW)
	]);
	assert.ok(a.ok && b.ok);
	assert.equal(a.value.draft.id, b.value.draft.id);
	assert.deepEqual([a.value.created, b.value.created].sort(), [false, true]);
	assert.equal((await listDrafts(db)).length, 1);

	// Drafts without an origin are never merged.
	const adHoc = { ...linkedinPost, origin: '' };
	const [c, d] = await Promise.all([
		fileDraft(db, 'owner', adHoc, NOW),
		fileDraft(db, 'owner', adHoc, NOW)
	]);
	assert.ok(c.ok && d.ok);
	assert.notEqual(c.value.draft.id, d.value.draft.id);
});

test('an approval lands only on the revision the owner looked at', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'agent', linkedinPost, NOW);
	assert.ok(filed.ok);
	const { id, revision } = filed.value.draft;

	// The agent rewrites the text after the owner opened the page.
	const rewritten = await edit(db, 'agent', id, { ...linkedinPost, body: 'Now 19/50.' }, LATER);
	assert.ok(rewritten.ok);
	assert.equal(rewritten.value.draft.revision, revision + 1);

	const stale = await decideDraft(db, 'owner', id, 'approve', LATER, { revision });
	assert.ok(!stale.ok);
	assert.match(stale.error, /changed since it was read/);
	assert.equal((await getDraft(db, id))?.status, 'draft');

	const fresh = await decideDraft(db, 'owner', id, 'approve', LATER, { revision: revision + 1 });
	assert.ok(fresh.ok);
	assert.equal(fresh.value.revision, revision + 2);
});

test('an edit based on an old revision is refused and changes nothing', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'owner', { ...linkedinPost, origin: '' }, NOW);
	assert.ok(filed.ok);
	const { id, revision } = filed.value.draft;
	assert.ok((await decide(db, 'owner', id, 'approve', NOW)).ok);

	// The agent read the draft before it was approved.
	const late = await edit(db, 'agent', id, { ...linkedinPost, body: 'Late 7.' }, LATER, revision);
	assert.ok(!late.ok);
	assert.match(late.error, /changed since it was read/);
	const stored = await getDraft(db, id);
	assert.equal(stored?.body, linkedinPost.body);
	assert.equal(stored?.status, 'approved');
});

test('an edit cannot move a draft onto an origin and channel another draft holds', async () => {
	const db = await memoryDatabase();
	const first = await fileDraft(db, 'agent', linkedinPost, NOW);
	const second = await fileDraft(db, 'agent', { ...linkedinPost, channel: 'discord' }, NOW);
	assert.ok(first.ok && second.ok);
	const moved = await edit(db, 'agent', second.value.draft.id, linkedinPost, LATER);
	assert.ok(!moved.ok);
	assert.match(moved.error, /already covers/);
});

test('once an agent has written the text, its numbers need a source', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(
		db,
		'owner',
		{ ...linkedinPost, body: 'A launch note.', sources: [], origin: '' },
		NOW
	);
	assert.ok(filed.ok);
	const { id } = filed.value.draft;
	assert.equal(filed.value.draft.agentWritten, false);

	const byAgent = await edit(
		db,
		'agent',
		id,
		{ ...linkedinPost, body: 'Performance improved by 99 percent.', sources: [], origin: '' },
		LATER
	);
	assert.ok(byAgent.ok);
	assert.equal(byAgent.value.draft.createdBy, 'owner');
	assert.equal(byAgent.value.draft.agentWritten, true);
	assert.deepEqual(codes(byAgent.value.issues), ['error:unsourced-number']);
	assert.ok(!(await decide(db, 'owner', id, 'approve', LATER)).ok);

	// A later owner edit does not wash that out.
	const byOwner = await edit(
		db,
		'owner',
		id,
		{ ...linkedinPost, body: 'Performance improved by 98 percent.', sources: [], origin: '' },
		LATER
	);
	assert.ok(byOwner.ok);
	assert.equal(byOwner.value.draft.agentWritten, true);
	assert.ok(!(await decide(db, 'owner', id, 'approve', LATER)).ok);
});

test('the open list still shows an old draft behind 200 newer posted ones', async () => {
	const db = await memoryDatabase();
	const open = await fileDraft(db, 'owner', { ...linkedinPost, origin: '' }, NOW);
	assert.ok(open.ok);
	for (let index = 0; index < 205; index += 1) {
		await db.run(
			`INSERT INTO drafts (channel, title, body, sources, origin, status, created_by, created_at, updated_at)
			 VALUES ('x', ?, 'b', '[]', '', 'posted', 'owner', ?, ?)`,
			[`posted ${index}`, NOW.toISOString(), NOW.toISOString()]
		);
	}
	const listed = await listDrafts(db, { statuses: ['draft', 'approved'] });
	assert.deepEqual(
		listed.map((draft) => draft.id),
		[open.value.draft.id]
	);
	assert.equal((await listDrafts(db, { statuses: ['posted'] })).length, 200);
	// Oldest first keeps the oldest when there are more than the limit.
	const oldest = await listDrafts(db, { statuses: ['posted'], oldestFirst: true });
	assert.equal(oldest[0]?.title, 'posted 0');
	assert.deepEqual(await listDrafts(db, { statuses: [] }), []);
});

// Runs `first` right before the first statement that matches, the way a
// second caller would get in between a read and the write that follows it.
function interleave(db: SqlDatabase, statement: RegExp, first: () => Promise<unknown>): SqlDatabase {
	let pending = true;
	const before = async (sql: string) => {
		if (pending && statement.test(sql)) {
			pending = false;
			await first();
		}
	};
	return {
		query: async (sql, params) => {
			await before(sql);
			return db.query(sql, params);
		},
		run: async (sql, params) => {
			await before(sql);
			return db.run(sql, params);
		}
	};
}

test('an approval that loses the race to an agent edit is not applied', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'agent', linkedinPost, NOW);
	assert.ok(filed.ok);
	const { id, revision } = filed.value.draft;

	// The agent's edit lands after the approval was checked, before it is written.
	const racing = interleave(db, /^UPDATE drafts SET status/, () =>
		edit(db, 'agent', id, { ...linkedinPost, body: 'Now 19/50.' }, LATER)
	);
	const approved = await decideDraft(racing, 'owner', id, 'approve', LATER, { revision });
	assert.ok(!approved.ok);
	assert.equal(approved.error, DRAFT_CHANGED);
	const stored = await getDraft(db, id);
	assert.equal(stored?.status, 'draft');
	assert.equal(stored?.body, 'Now 19/50.');
});

test('an agent edit that loses the race to an approval is not applied', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'agent', linkedinPost, NOW);
	assert.ok(filed.ok);
	const { id, revision } = filed.value.draft;

	const racing = interleave(db, /^UPDATE OR IGNORE drafts/, () =>
		decide(db, 'owner', id, 'approve', LATER)
	);
	const edited = await editDraft(racing, 'agent', id, { ...linkedinPost, body: 'Now 19/50.' }, LATER, revision);
	assert.ok(!edited.ok);
	assert.equal(edited.error, DRAFT_CHANGED);
	const stored = await getDraft(db, id);
	assert.equal(stored?.status, 'approved');
	assert.equal(stored?.body, linkedinPost.body);
});

test('an edit that loses the race for a channel is refused, not an error page', async () => {
	const db = await memoryDatabase();
	const onDiscord = await fileDraft(db, 'agent', { ...linkedinPost, channel: 'discord' }, NOW);
	assert.ok(onDiscord.ok);
	const { id, revision } = onDiscord.value.draft;

	// Somebody files the LinkedIn draft for the same origin in between.
	const racing = interleave(db, /^UPDATE OR IGNORE drafts/, () =>
		fileDraft(db, 'agent', linkedinPost, LATER)
	);
	const moved = await editDraft(racing, 'owner', id, linkedinPost, LATER, revision);
	assert.ok(!moved.ok);
	assert.match(moved.error, /already covers blog:mesh-distill-plugin-orin-nano on linkedin/);
	assert.equal((await getDraft(db, id))?.channel, 'discord');
});

test('an edit keeps the origin the draft was filed with', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'agent', linkedinPost, NOW);
	assert.ok(filed.ok);
	const { id } = filed.value.draft;

	const { origin: _origin, ...withoutOrigin } = linkedinPost;
	const edited = await edit(db, 'agent', id, { ...withoutOrigin, body: 'Now 19/50.' }, LATER);
	assert.ok(edited.ok);
	assert.equal(edited.value.draft.origin, linkedinPost.origin);
	// So filing for that origin again still finds it.
	const again = await fileDraft(db, 'agent', linkedinPost, LATER);
	assert.ok(again.ok);
	assert.deepEqual([again.value.created, again.value.draft.id], [false, id]);

	const moved = await edit(db, 'agent', id, { ...linkedinPost, origin: 'blog:other' }, LATER);
	assert.ok(!moved.ok);
	assert.match(moved.error, /origin of a draft cannot be changed/);
});

test('a checklist entry is todo, then done, then stale when the copy changes', async () => {
	const db = await memoryDatabase();
	const linkedin = checklistPlatforms().find((platform) => platform.id === 'linkedin');
	assert.ok(linkedin);
	// LinkedIn carries its own copy plus one field per role from /experience.
	const own = brandPlatforms.find((platform) => platform.id === 'linkedin');
	assert.ok(own && linkedin.fields.length > own.fields.length);

	const state = async () =>
		(await checklistEntries(await checklistMarks(db))).find((entry) => entry.platform.id === 'linkedin')
			?.state;
	assert.equal(await state(), 'todo');

	await markChecklist(db, 'linkedin', await copyHash(linkedin), NOW);
	assert.equal(await state(), 'done');

	const reworded = {
		...linkedin,
		fields: linkedin.fields.map((field) => ({ ...field, text: `${field.text}!` }))
	};
	await markChecklist(db, 'linkedin', await copyHash(reworded), NOW);
	assert.equal(await state(), 'stale');

	await clearChecklist(db, 'linkedin');
	assert.equal(await state(), 'todo');

	// A role's title and employer live in the label: a change there is a change.
	const [first, ...rest] = linkedin.fields;
	assert.ok(first);
	const retitled = { ...linkedin, fields: [{ ...first, label: `${first.label} (new)` }, ...rest] };
	assert.notEqual(await copyHash(retitled), await copyHash(linkedin));
});

const report = {
	schema: 1,
	generated_at: '2026-12-29T08:00:05+00:00',
	overall: 'drift',
	applied: true,
	run_url: 'https://github.com/kleinbem/kleinbem-site/actions/runs/42',
	platforms: [
		{
			id: 'huggingface',
			status: 'drift',
			findings: [{ status: 'drift', message: 'model:kleinbem/x missing kleinbem.dev backlink' }]
		},
		{ id: 'github', status: 'ok', findings: [{ status: 'ok', message: 'fields match' }] }
	]
};

test('parseSyncReport accepts the script output and rejects anything else', () => {
	const parsed = parseSyncReport(report);
	assert.ok(parsed.ok);
	assert.equal(parsed.value.generatedAt, '2026-12-29T08:00:05.000Z');
	assert.equal(parsed.value.platforms[0]?.findings[0]?.status, 'drift');

	for (const [bad, reason] of [
		[{ ...report, schema: 2 }, /unsupported report schema/],
		[{ ...report, overall: 'fine' }, /overall/],
		[{ ...report, generated_at: 'yesterday' }, /generated_at/],
		[{ ...report, run_url: 'https://evil.example/runs/1' }, /run_url/],
		[{ ...report, platforms: [{ id: 'x', status: 'great', findings: [] }] }, /unknown status/],
		[{ ...report, platforms: [{ id: '<script>', status: 'ok', findings: [] }] }, /platform id/],
		[{ ...report, platforms: [{ id: 'x', status: 'ok', findings: [{ status: 'ok' }] }] }, /malformed finding/],
		['{}', /must be an object/]
	] as const) {
		const result = parseSyncReport(bad);
		assert.ok(!result.ok);
		assert.match(result.error, reason);
	}
});

test('a report with one finding per Hugging Face repo is accepted', () => {
	const findings = Array.from({ length: 450 }, (_, index) => ({
		status: 'ok',
		message: `model:kleinbem/repo-${index} already links kleinbem.dev`
	}));
	const parsed = parseSyncReport({
		...report,
		platforms: [{ id: 'huggingface', status: 'ok', findings }]
	});
	assert.ok(parsed.ok);
	assert.equal(parsed.value.platforms[0]?.findings.length, 450);
});

test('a report may say how many findings the sync left out', () => {
	const platform = { id: 'huggingface', status: 'drift', findings: report.platforms[0]?.findings ?? [] };
	const parsed = parseSyncReport({ ...report, platforms: [{ ...platform, omitted: 4188 }] });
	assert.ok(parsed.ok);
	assert.equal(parsed.value.platforms[0]?.omitted, 4188);
	// Reports without the count have left nothing out.
	const plain = parseSyncReport({ ...report, platforms: [platform] });
	assert.ok(plain.ok);
	assert.equal(plain.value.platforms[0]?.omitted, 0);
	for (const omitted of [-1, 1.5, '3', null]) {
		assert.ok(!parseSyncReport({ ...report, platforms: [{ ...platform, omitted }] }).ok, String(omitted));
	}
});

test('the notes list what needs a look, and say when lines were left out', () => {
	const findings = [
		{ status: 'ok', message: 'fine' },
		{ status: 'drift', message: 'bio differs' },
		{ status: 'skipped', message: 'no token' }
	] as const;
	assert.deepEqual(syncNotes({ id: 'github', status: 'drift', findings, omitted: 0 }), ['bio differs']);
	assert.deepEqual(syncNotes({ id: 'github', status: 'drift', findings, omitted: 12 }), [
		'bio differs',
		'12 more lines are only in the run log.'
	]);
});

test('the sync keeps its report below what the endpoint accepts', () => {
	const producer = readFileSync(
		new URL('../scripts/sync_profiles_lib/report.py', import.meta.url),
		'utf8'
	);
	const kib = /^MAX_REPORT_BYTES: Final\[int\] = (\d+) \* 1024$/m.exec(producer)?.[1];
	assert.ok(kib, 'could not find MAX_REPORT_BYTES');
	assert.ok(Number(kib) * 1024 < MAX_REPORT_BODY_BYTES);
});

test('the newest sync report wins', async () => {
	const db = await memoryDatabase();
	assert.equal(await latestSyncReport(db), null);
	const older = parseSyncReport({ ...report, overall: 'error' });
	const newer = parseSyncReport(report);
	assert.ok(older.ok && newer.ok);
	await saveSyncReport(db, older.value, NOW);
	await saveSyncReport(db, newer.value, LATER);
	const latest = await latestSyncReport(db);
	assert.equal(latest?.receivedAt, LATER.toISOString());
	assert.equal(latest?.report.overall, 'drift');
});

test('settings start with promotion off and no auto-actions, and drop unknown ones', async () => {
	const db = await memoryDatabase();
	assert.deepEqual(await loadSettings(db), { sitePromotion: false, autoActions: [] });
	await saveSettings(db, { sitePromotion: true, autoActions: ['drift-check'] });
	assert.deepEqual(await loadSettings(db), { sitePromotion: true, autoActions: ['drift-check'] });
	await db.run("UPDATE studio_meta SET value = ? WHERE key = 'setting:auto_actions'", [
		JSON.stringify(['drift-check', 'post-to-x'])
	]);
	assert.deepEqual((await loadSettings(db)).autoActions, ['drift-check']);
});

test('the overview queues undecided and approved drafts, oldest first, and flags a stale CV', async () => {
	const db = await memoryDatabase();
	const first = await fileDraft(db, 'agent', linkedinPost, NOW);
	const second = await fileDraft(db, 'owner', { ...linkedinPost, channel: 'x', origin: '' }, NOW);
	const third = await fileDraft(db, 'owner', { ...linkedinPost, channel: 'discord', origin: '' }, NOW);
	assert.ok(first.ok && second.ok && third.ok);
	await decide(db, 'owner', second.value.draft.id, 'approve', LATER);
	await decide(db, 'owner', third.value.draft.id, 'reject', LATER);

	const state = await overview(db);
	assert.deepEqual(
		state.queue.map((draft) => draft.id),
		[first.value.draft.id, second.value.draft.id]
	);
	assert.deepEqual(state.draftCounts, { draft: 1, approved: 1, posted: 0, rejected: 1 });
	assert.equal(state.cv.stale, true);
	assert.equal(state.cv.lastBuild, null);
});

// --- MCP tools ---

test('no MCP tool can approve, reject or post', () => {
	const names = STUDIO_TOOLS.map((tool) => tool.name);
	assert.deepEqual(names, [
		'studio_status',
		'studio_list_drafts',
		'studio_get_draft',
		'studio_file_draft',
		'studio_update_draft',
		'studio_report_cv_build'
	]);
});

test('an agent files a draft over MCP, reads it back and reports a CV build', async () => {
	const db = await memoryDatabase();
	const context = { db, actor: 'agent', now: NOW } as const;

	const filed = await callStudioTool('studio_file_draft', linkedinPost, context);
	assert.equal(filed.isError, undefined);
	const { draft } = filed.data as { draft: { id: number; status: string; createdBy: string } };
	assert.equal(draft.status, 'draft');
	assert.equal(draft.createdBy, 'agent');

	const listed = await callStudioTool('studio_list_drafts', { status: 'draft' }, context);
	assert.equal((listed.data as { drafts: unknown[] }).drafts.length, 1);
	assert.equal((await callStudioTool('studio_list_drafts', { status: 'nope' }, context)).isError, true);
	assert.equal((await callStudioTool('studio_get_draft', { id: 999 }, context)).isError, true);
	assert.equal((await callStudioTool('studio_approve_draft', { id: draft.id }, context)).isError, true);

	const status = await callStudioTool('studio_status', {}, context);
	const { cv } = status.data as { cv: { ssotHash: string; stale: boolean } };
	assert.equal(cv.stale, true);
	assert.equal(
		(await callStudioTool('studio_report_cv_build', { ssot_hash: 'abc', pages: 2 }, context)).isError,
		true
	);
	const built = await callStudioTool(
		'studio_report_cv_build',
		{ ssot_hash: cv.ssotHash, pages: 2 },
		context
	);
	assert.equal(built.isError, undefined);
	const after = await callStudioTool('studio_status', {}, context);
	assert.equal((after.data as { cv: { stale: boolean } }).cv.stale, false);
});

test('an agent edit over MCP must name the revision it read', async () => {
	const db = await memoryDatabase();
	const context = { db, actor: 'agent', now: NOW } as const;
	const filed = await callStudioTool('studio_file_draft', linkedinPost, context);
	const { draft } = filed.data as { draft: { id: number; revision: number } };
	const { origin: _origin, ...content } = linkedinPost;
	const update = STUDIO_TOOLS.find((tool) => tool.name === 'studio_update_draft');
	assert.ok((update?.inputSchema.required as string[]).includes('revision'));

	const blind = await callStudioTool('studio_update_draft', { id: draft.id, ...content }, context);
	assert.equal(blind.isError, true);

	// The owner corrects the text; the agent still holds the old revision.
	const corrected = await edit(db, 'owner', draft.id, { ...linkedinPost, body: 'Owner: 18/50.' }, LATER);
	assert.ok(corrected.ok);
	const stale = await callStudioTool(
		'studio_update_draft',
		{ id: draft.id, revision: draft.revision, ...content },
		context
	);
	assert.equal(stale.isError, true);
	assert.equal((await getDraft(db, draft.id))?.body, 'Owner: 18/50.');

	const fresh = await callStudioTool(
		'studio_update_draft',
		{ id: draft.id, revision: corrected.value.draft.revision, ...content, body: 'Agent: 19/50.' },
		context
	);
	assert.equal(fresh.isError, undefined);
	const stored = await getDraft(db, draft.id);
	assert.equal(stored?.body, 'Agent: 19/50.');
	assert.equal(stored?.origin, linkedinPost.origin);
});

// --- spaces ---

async function spacesFor(
	done: readonly string[],
	sync: Parameters<typeof buildSpaces>[0]['sync'],
	queue: Parameters<typeof buildSpaces>[0]['queue']
) {
	const fresh = await checklistEntries(new Map());
	const marks = new Map(
		fresh
			.filter((entry) => done.includes(entry.platform.id))
			.map((entry) => [entry.platform.id, { hash: entry.hash, at: NOW.toISOString() }])
	);
	return buildSpaces({ checklist: await checklistEntries(marks), sync, queue });
}

test('a space gathers its links, sync result, paste state and waiting drafts', async () => {
	const parsed = parseSyncReport({
		...report,
		platforms: [
			{ id: 'github', status: 'ok', findings: [{ status: 'ok', message: 'fields match' }] },
			{ id: 'devto', status: 'manual', findings: [{ status: 'manual', message: 'bio missing' }] },
			{ id: 'readme', status: 'ok', findings: [{ status: 'ok', message: 'links all posts' }] }
		]
	});
	assert.ok(parsed.ok);
	const { spaces, syncOnly } = await spacesFor(['devto', 'x', 'linkedin'], parsed.value, [
		{ channel: 'x', status: 'draft' },
		{ channel: 'x', status: 'approved' },
		{ channel: 'x', status: 'approved' },
		{ channel: 'discord', status: 'draft' }
	]);
	const byId = new Map(spaces.map((space) => [space.id, space]));

	// Kept by the sync job: nothing to paste, and in step.
	const github = byId.get('github');
	assert.deepEqual(
		[github?.kind, github?.pasted, github?.sync?.status, github?.drafts, github?.needsYou],
		['api', null, 'ok', null, false]
	);
	assert.equal(github?.profileUrl, 'https://github.com/kleinbem');

	// Pasted, but the sync still found something to do by hand.
	const devto = byId.get('devto');
	assert.deepEqual(devto?.sync, { status: 'manual', notes: ['bio missing'] });
	assert.deepEqual([devto?.pasted?.state, devto?.needsYou], ['done', true]);

	// A channel counts its own drafts and nobody else's.
	assert.deepEqual(byId.get('x')?.drafts, { channel: 'x', toReview: 1, toPost: 2 });
	assert.equal(byId.get('x')?.needsYou, true);
	assert.deepEqual(byId.get('linkedin')?.drafts, { channel: 'linkedin', toReview: 0, toPost: 0 });
	assert.equal(byId.get('linkedin')?.needsYou, false);

	// Never pasted, no public page of its own.
	const indeed = byId.get('indeed');
	assert.deepEqual([indeed?.profileUrl, indeed?.pasted?.state, indeed?.needsYou], [null, 'todo', true]);

	// What the sync checks besides the platforms is kept apart.
	assert.deepEqual(syncOnly, [{ id: 'readme', status: 'ok', notes: [] }]);
});

test('spaces that need the owner come first, otherwise in the order of brand.ts', async () => {
	const all = checklistPlatforms().map((platform) => platform.id);
	const settled = await spacesFor(all, null, []);
	assert.deepEqual(
		settled.spaces.map((space) => space.id),
		all
	);
	assert.ok(settled.spaces.every((space) => !space.needsYou && space.sync === null));

	const { spaces } = await spacesFor(
		all.filter((id) => id !== 'gravatar' && id !== 'xing'),
		null,
		[]
	);
	assert.deepEqual(
		spaces.slice(0, 3).map((space) => [space.id, space.needsYou]),
		[
			['xing', true],
			['gravatar', true],
			['github', false]
		]
	);
});

test('other places are the public links no platform owns', () => {
	const others = otherPlaces();
	assert.deepEqual(
		others.map((place) => place.label),
		['GitHub Org', 'GitLab', 'crates.io']
	);
});

test('the Studio manifest is public, installable and stays inside the Studio', () => {
	const manifest = JSON.parse(
		readFileSync(new URL('../static/studio.webmanifest', import.meta.url), 'utf8')
	) as {
		start_url: string;
		scope: string;
		display: string;
		icons: { src: string; sizes: string; type: string }[];
	};
	assert.equal(manifest.display, 'standalone');
	assert.equal(studioArea(manifest.start_url), 'page');
	assert.ok(manifest.start_url.startsWith(manifest.scope));
	// The browser fetches the manifest and its icons without the session.
	assert.equal(studioArea('/studio.webmanifest'), null);
	for (const icon of manifest.icons) {
		assert.equal(studioArea(icon.src), null, icon.src);
		const file = readFileSync(new URL(`../static${icon.src}`, import.meta.url));
		if (icon.type === 'image/png') {
			// Width and height sit at bytes 16 and 20 of a PNG.
			assert.equal(`${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`, icon.sizes, icon.src);
		}
	}
	assert.deepEqual(
		manifest.icons.filter((icon) => icon.type === 'image/png').map((icon) => icon.sizes),
		['192x192', '512x512']
	);
});
