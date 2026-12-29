// sync-profiles.yaml posts the result of each profile sync here
// (scripts/sync_profiles.py --json-report); the dashboard shows the latest.
import type { RequestHandler } from './$types';
import { readTextLimited } from '#lib/server/body.js';
import { agentStudio } from '#lib/server/studio/locals.js';
import { parseSyncReport } from '#lib/server/studio/report.js';
import { saveSyncReport } from '#lib/server/studio/store.js';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'no-store' };
// A real report is a few KiB; one finding per Hugging Face repo adds up slowly.
const MAX_BODY_BYTES = 512 * 1024;

export const POST: RequestHandler = async ({ request, locals }) => {
	const { db } = agentStudio(locals);
	const body = await readTextLimited(request, MAX_BODY_BYTES);
	if (body === null) {
		return Response.json({ error: 'report is too large' }, { status: 413, headers: NO_STORE });
	}
	let raw: unknown;
	try {
		raw = JSON.parse(body);
	} catch {
		return Response.json({ error: 'body is not JSON' }, { status: 400, headers: NO_STORE });
	}
	const report = parseSyncReport(raw);
	if (!report.ok) {
		return Response.json({ error: report.error }, { status: 400, headers: NO_STORE });
	}
	await saveSyncReport(db, report.value, new Date());
	return Response.json({ stored: true }, { headers: NO_STORE });
};
