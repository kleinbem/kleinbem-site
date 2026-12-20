// Minimal remote MCP server exposing the site's public profile data as read-only tools.
// No SDK and stateless: every tool reads static data, so there are no sessions and
// no SSE stream: one JSON-RPC object per request, a bare 202 for notifications.
import type { RequestHandler } from './$types';
import { site } from '#lib/data/site.js';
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

export const prerender = false;

const PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = { name: 'kleinbem-dev', version: '1.0.0' };

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type, Mcp-Session-Id'
};

type JsonRpcRequest = {
	jsonrpc: '2.0';
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
};

const TOOLS = [
	{
		name: 'get_profile',
		description:
			"Get Martin Kleinberger's professional profile: name, role, tagline, bio, contact email, and location/availability.",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	{
		name: 'get_services',
		description:
			"List the consulting services Martin Kleinberger offers, including key deliverables, target clients, and FAQs.",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	{
		name: 'get_experience',
		description: "Get Martin Kleinberger's work experience history and skill list.",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	{
		name: 'get_links',
		description:
			"Get links to Martin Kleinberger's professional profiles and social accounts (GitHub, X, Substack, etc).",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	{
		name: 'get_blog_posts',
		description:
			"List Martin Kleinberger's published blog posts with slug, title, description, pubDate, and URLs.",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	{
		name: 'get_blog_post',
		description: "Get the full Markdown content and metadata of a blog post by slug.",
		inputSchema: {
			type: 'object',
			properties: {
				slug: { type: 'string', description: 'Post slug from get_blog_posts.' }
			},
			required: ['slug'],
			additionalProperties: false
		}
	}
] as const;

function callTool(
	name: string,
	args: Record<string, unknown>
): { data: unknown; isError?: boolean } {
	switch (name) {
		case 'get_profile':
			return {
				data: {
					name: site.name,
					role: site.role,
					tagline: site.tagline,
					bio: site.bio.replace(/\s+/g, ' ').trim(),
					email: site.email,
					location: site.location,
					url: 'https://www.kleinbem.dev'
				}
			};
		case 'get_services':
			return { data: { services, faqs } };
		case 'get_experience':
			return { data: { experience, skills, education, certifications, languages } };
		case 'get_links':
			return { data: { links: links.filter((l) => !l.url.includes('your-handle')) } };
		case 'get_blog_posts':
			return {
				data: {
					posts: getPosts().map((p) => ({
						slug: p.slug,
						title: p.title,
						description: p.description,
						pubDate: p.pubDate.toISOString(),
						url: `https://www.kleinbem.dev/blog/${p.slug}`,
						markdownUrl: `https://www.kleinbem.dev/blog/${p.slug}.md`
					}))
				}
			};
		case 'get_blog_post': {
			const slug = typeof args.slug === 'string' ? args.slug : '';
			const post = slug ? getPost(slug) : undefined;
			if (!post) return { data: { error: `Unknown blog post slug: ${slug}` }, isError: true };
			return {
				data: {
					slug: post.slug,
					title: post.title,
					description: post.description,
					pubDate: post.pubDate.toISOString(),
					url: `https://www.kleinbem.dev/blog/${post.slug}`,
					markdown: post.markdown
				}
			};
		}
		default:
			return { data: undefined };
	}
}

// null, arrays (batches aren't supported) and primitives are valid JSON but not a request.
function isJsonRpcRequest(msg: unknown): msg is JsonRpcRequest {
	if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) return false;
	const { jsonrpc, method, id, params } = msg as Record<string, unknown>;
	const idOk = id === undefined || id === null || typeof id === 'string' || typeof id === 'number';
	const paramsOk = params === undefined || (typeof params === 'object' && params !== null);
	return jsonrpc === '2.0' && typeof method === 'string' && idOk && paramsOk;
}

function jsonRpcResult(id: JsonRpcRequest['id'], result: unknown) {
	return Response.json({ jsonrpc: '2.0', id, result }, { headers: CORS_HEADERS });
}

function jsonRpcError(id: JsonRpcRequest['id'], code: number, message: string) {
	return Response.json(
		{ jsonrpc: '2.0', id: id ?? null, error: { code, message } },
		{
			status: code === -32700 || code === -32600 ? 400 : 200,
			headers: CORS_HEADERS
		}
	);
}

export const GET: RequestHandler = async () =>
	Response.json(
		{
			name: SERVER_INFO.name,
			description: 'Remote MCP server for kleinbem.dev — see https://modelcontextprotocol.io',
			protocol: 'MCP (Model Context Protocol)',
			transport: 'Streamable HTTP — POST JSON-RPC 2.0 to this URL',
			tools: TOOLS.map((t) => t.name)
		},
		{ headers: CORS_HEADERS }
	);

export const OPTIONS: RequestHandler = async () => new Response(null, { headers: CORS_HEADERS });

export const POST: RequestHandler = async ({ request }) => {
	let msg: unknown;
	try {
		msg = await request.json();
	} catch {
		return jsonRpcError(null, -32700, 'Parse error');
	}
	if (!isJsonRpcRequest(msg)) return jsonRpcError(null, -32600, 'Invalid Request');

	const { id, method, params } = msg;
	const isNotification = id === undefined;

	switch (method) {
		case 'initialize':
			return jsonRpcResult(id, {
				protocolVersion: PROTOCOL_VERSION,
				capabilities: { tools: {} },
				serverInfo: SERVER_INFO
			});

		case 'notifications/initialized':
			// Notifications get no JSON-RPC response, just a bare 202.
			return new Response(null, { status: 202, headers: CORS_HEADERS });

		case 'ping':
			return jsonRpcResult(id, {});

		case 'tools/list':
			return jsonRpcResult(id, { tools: TOOLS });

		case 'tools/call': {
			const toolName = params?.name as string | undefined;
			const tool = TOOLS.find((t) => t.name === toolName);
			if (!tool) {
				return isNotification
					? new Response(null, { status: 202, headers: CORS_HEADERS })
					: jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
			}
			const args =
				params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
					? (params.arguments as Record<string, unknown>)
					: {};
			const { data, isError } = callTool(tool.name, args);
			return jsonRpcResult(id, {
				content: [{ type: 'text', text: JSON.stringify(data) }],
				isError: Boolean(isError)
			});
		}

		default:
			return isNotification
				? new Response(null, { status: 202, headers: CORS_HEADERS })
				: jsonRpcError(id, -32601, `Method not found: ${method}`);
	}
};
