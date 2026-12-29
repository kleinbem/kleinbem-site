import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SignJWT } from 'jose';
import { brandPlatforms } from '../src/lib/data/brand.ts';
import {
	isAgentToken,
	isStaff,
	studioAccess,
	studioArea
} from '../src/lib/server/studio/access.ts';
import { checklistEntries, checklistPlatforms, copyHash } from '../src/lib/server/studio/checklist.ts';
import {
	canEdit,
	lintDraft,
	nextStatus,
	parseDraftContent,
	postLength,
	splitPosts,
	type LintIssue
} from '../src/lib/server/studio/drafts.ts';
import { callStudioTool, STUDIO_TOOLS } from '../src/lib/server/studio/mcp-tools.ts';
import { parseSyncReport } from '../src/lib/server/studio/report.ts';
import { ensureSchema, SCHEMA_VERSION } from '../src/lib/server/studio/schema.ts';
import {
	decideDraft,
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
	const issues = lintDraft({ channel: 'x', body, sources: [], createdBy: 'owner' }, PROMOTION_OFF);
	assert.deepEqual(codes(issues), ['error:too-long']);
	assert.match(issues[0]?.message ?? '', /post 2 is 281 characters, limit 280/);
	const fits = lintDraft(
		{ channel: 'x', body: 'a'.repeat(280), sources: [], createdBy: 'owner' },
		PROMOTION_OFF
	);
	assert.deepEqual(codes(fits), []);
});

test('lint blocks an open [GAP] marker', () => {
	const issues = lintDraft(
		{ channel: 'discord', body: 'Released [GAP: version] today.', sources: [], createdBy: 'owner' },
		PROMOTION_OFF
	);
	assert.deepEqual(codes(issues), ['error:gap']);
});

test('numbers without a source block the agent and only warn the owner', () => {
	const draft = { channel: 'linkedin', body: 'Pass rate rose to 18/50.', sources: [] } as const;
	assert.deepEqual(codes(lintDraft({ ...draft, createdBy: 'agent' }, PROMOTION_OFF)), [
		'error:unsourced-number'
	]);
	assert.deepEqual(codes(lintDraft({ ...draft, createdBy: 'owner' }, PROMOTION_OFF)), [
		'warning:unsourced-number'
	]);
	// Digits inside a link are not a claim.
	assert.deepEqual(
		codes(
			lintDraft(
				{ channel: 'linkedin', body: 'See https://github.com/Mesh-LLM/mesh-llm/pull/3298', sources: [], createdBy: 'agent' },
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
		createdBy: 'owner'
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
			createdBy: 'owner'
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

	const byAgent = await decideDraft(db, 'agent', id, 'approve', LATER);
	assert.ok(!byAgent.ok);
	assert.equal((await getDraft(db, id))?.status, 'draft');

	const approved = await decideDraft(db, 'owner', id, 'approve', LATER);
	assert.ok(approved.ok);
	assert.equal(approved.value.status, 'approved');
	assert.equal(approved.value.decidedAt, LATER.toISOString());

	const badUrl = await decideDraft(db, 'owner', id, 'post', LATER, 'javascript:alert(1)');
	assert.ok(!badUrl.ok);
	const posted = await decideDraft(db, 'owner', id, 'post', LATER, 'https://www.linkedin.com/posts/x');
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
	assert.ok(!(await decideDraft(db, 'owner', id, 'approve', LATER)).ok);

	const fixed = await editDraft(db, 'agent', id, { ...linkedinPost, origin: '' }, LATER);
	assert.ok(fixed.ok);
	assert.deepEqual(codes(fixed.value.issues), []);
	assert.ok((await decideDraft(db, 'owner', id, 'approve', LATER)).ok);
});

test('editing an approved draft voids the approval, and the agent cannot do it', async () => {
	const db = await memoryDatabase();
	const filed = await fileDraft(db, 'agent', linkedinPost, NOW);
	assert.ok(filed.ok);
	const { id } = filed.value.draft;
	assert.ok((await decideDraft(db, 'owner', id, 'approve', NOW)).ok);

	const byAgent = await editDraft(db, 'agent', id, { ...linkedinPost, body: 'Sneaky 99.' }, LATER);
	assert.ok(!byAgent.ok);
	assert.equal((await getDraft(db, id))?.body, linkedinPost.body);

	const byOwner = await editDraft(db, 'owner', id, { ...linkedinPost, body: 'Reworded 18/50.' }, LATER);
	assert.ok(byOwner.ok);
	assert.equal(byOwner.value.draft.status, 'draft');
	assert.equal(byOwner.value.draft.decidedAt, null);
	assert.ok(!(await editDraft(db, 'owner', 999, linkedinPost, LATER)).ok);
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
	await decideDraft(db, 'owner', second.value.draft.id, 'approve', LATER);
	await decideDraft(db, 'owner', third.value.draft.id, 'reject', LATER);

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
