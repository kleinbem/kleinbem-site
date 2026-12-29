// MCP for the agents that coordinate the brand: status, drafts, CV builds.
// Private (Bearer token, checked in hooks.server.ts) and without CORS; the
// public read-only server is /api/mcp.
import type { RequestHandler } from './$types';
import { dispatchMcp, MCP_PARSE_ERROR, mcpResponse } from '#lib/server/mcp.js';
import { agentStudio } from '#lib/server/studio/locals.js';
import { callStudioTool, STUDIO_TOOLS } from '#lib/server/studio/mcp-tools.js';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'no-store' };
const SERVER_INFO = { name: 'kleinbem-brand-studio', version: '1.0.0' };

export const POST: RequestHandler = async ({ request, locals }) => {
	const { db } = agentStudio(locals);
	let msg: unknown;
	try {
		msg = await request.json();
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
