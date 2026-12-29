// MCP for the agents that coordinate the brand: status, drafts, CV builds.
// Private (Bearer token, checked in hooks.server.ts) and without CORS; the
// public read-only server is /api/mcp.
import type { RequestHandler } from './$types';
import { readTextLimited } from '#lib/server/body.js';
import { dispatchMcp, MCP_PARSE_ERROR, mcpResponse } from '#lib/server/mcp.js';
import { agentStudio } from '#lib/server/studio/locals.js';
import { callStudioTool, STUDIO_TOOLS } from '#lib/server/studio/mcp-tools.js';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'no-store' };
// The largest valid call is a draft of 20,000 characters plus its sources.
const MAX_BODY_BYTES = 256 * 1024;
const SERVER_INFO = { name: 'kleinbem-brand-studio', version: '1.0.0' };

export const POST: RequestHandler = async ({ request, locals }) => {
	const { db } = agentStudio(locals);
	const body = await readTextLimited(request, MAX_BODY_BYTES);
	if (body === null) {
		return Response.json({ error: 'request is too large' }, { status: 413, headers: NO_STORE });
	}
	let msg: unknown;
	try {
		msg = JSON.parse(body);
	} catch {
		return Response.json(MCP_PARSE_ERROR, { status: 400, headers: NO_STORE });
	}
	const outcome = await dispatchMcp(msg, {
		info: SERVER_INFO,
		tools: STUDIO_TOOLS,
		call: (name, args) => callStudioTool(name, args, { db, actor: 'agent', now: new Date() })
	});
	return mcpResponse(outcome, NO_STORE);
};
