// Minimal remote MCP server exposing the site's public profile data as read-only tools.
// No SDK and stateless: every tool reads static data, so there are no sessions and
// no SSE stream: one JSON-RPC object per request, a bare 202 for notifications.
import type { RequestHandler } from './$types';
import { SITE_ORIGIN, site } from '#lib/data/site.js';
import { links } from '#lib/data/links.js';
import { getPost, getPosts } from '#lib/blog/index.js';
import { services, faqs } from '#lib/data/services.js';
import {
	certifications,
	education,
	experience,
	languages,
	skills
} from '#lib/data/experience.js';
import {
	MCP_PARSE_ERROR,
	MCP_TOOLS,
	SERVER_INFO,
	handleMcpRequest,
	mcpResponse,
	type McpDataProvider
} from '#lib/server/mcp.js';

export const prerender = false;

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type, Mcp-Session-Id'
};

const provider: McpDataProvider = {
	getProfile: () => ({
		name: site.name,
		role: site.role,
		tagline: site.tagline,
		bio: site.bio.replace(/\s+/g, ' ').trim(),
		email: site.email,
		location: site.location,
		url: SITE_ORIGIN
	}),
	getServices: () => ({ services, faqs }),
	getExperience: () => ({ experience, skills, education, certifications, languages }),
	getLinks: () => ({ links: links.filter((l) => !l.url.includes('your-handle')) }),
	getPosts,
	getPost
};

export const GET: RequestHandler = async () =>
	Response.json(
		{
			name: SERVER_INFO.name,
			description: 'Remote MCP server for kleinbem.dev — see https://modelcontextprotocol.io',
			protocol: 'MCP (Model Context Protocol)',
			transport: 'Streamable HTTP — POST JSON-RPC 2.0 to this URL',
			tools: MCP_TOOLS.map((t) => t.name)
		},
		{ headers: CORS_HEADERS }
	);

export const OPTIONS: RequestHandler = async () => new Response(null, { headers: CORS_HEADERS });

export const POST: RequestHandler = async ({ request }) => {
	let msg: unknown;
	try {
		msg = await request.json();
	} catch {
		return Response.json(MCP_PARSE_ERROR, { status: 400, headers: CORS_HEADERS });
	}
	return mcpResponse(await handleMcpRequest(msg, provider), CORS_HEADERS);
};
