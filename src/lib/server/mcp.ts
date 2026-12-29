// Stateless MCP JSON-RPC 2.0 dispatcher: the public tools of /api/mcp, and the
// protocol half that /api/studio/mcp reuses with its own tools.
// Kept free of SvelteKit/Vite runtime imports so node --test runs directly against it
// (which also requires the .ts extension below for Node's --experimental-strip-types).
import { SITE_ORIGIN } from '#lib/data/site.ts';

export const PROTOCOL_VERSION = '2025-06-18';
export const SERVER_INFO = { name: 'kleinbem-dev', version: '1.0.0' } as const;

export type JsonRpcRequest = {
	jsonrpc: '2.0';
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
};

export type McpBlogPostSummary = {
	slug: string;
	title: string;
	description: string;
	pubDate: Date;
	markdown: string;
};

export type McpDataProvider = {
	getProfile: () => unknown;
	getServices: () => unknown;
	getExperience: () => unknown;
	getLinks: () => unknown;
	getPosts: () => McpBlogPostSummary[];
	getPost: (slug: string) => McpBlogPostSummary | undefined;
};

export type McpTool = {
	readonly name: string;
	readonly description: string;
	readonly inputSchema: object;
};

export type McpToolResult = { readonly data: unknown; readonly isError?: boolean };

export type McpServer = {
	readonly info: { readonly name: string; readonly version: string };
	readonly tools: readonly McpTool[];
	// Only called with the name of a listed tool.
	call(name: string, args: Record<string, unknown>): McpToolResult | Promise<McpToolResult>;
};

export type McpDispatchOutcome =
	| { kind: 'notification' }
	| { kind: 'result'; id: string | number | null; result: unknown }
	| { kind: 'error'; id: string | number | null; code: number; message: string; status: number };

export const MCP_TOOLS = [
	{
		name: 'get_profile',
		description:
			"Get Martin Kleinberger's professional profile: name, role, tagline, bio, contact email, and location/availability.",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	{
		name: 'get_services',
		description:
			'List the consulting services Martin Kleinberger offers, including key deliverables, target clients, and FAQs.',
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
		description: 'Get the full Markdown content and metadata of a blog post by slug.',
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

// null, arrays (batches aren't supported), and primitives are valid JSON but not a request.
export function isJsonRpcRequest(msg: unknown): msg is JsonRpcRequest {
	if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) return false;
	const { jsonrpc, method, id, params } = msg as Record<string, unknown>;
	const idOk = id === undefined || id === null || typeof id === 'string' || typeof id === 'number';
	const paramsOk =
		params === undefined || (typeof params === 'object' && params !== null && !Array.isArray(params));
	return jsonrpc === '2.0' && typeof method === 'string' && idOk && paramsOk;
}

function callTool(
	name: string,
	args: Record<string, unknown>,
	deps: McpDataProvider
): McpToolResult {
	switch (name) {
		case 'get_profile':
			return { data: deps.getProfile() };
		case 'get_services':
			return { data: deps.getServices() };
		case 'get_experience':
			return { data: deps.getExperience() };
		case 'get_links':
			return { data: deps.getLinks() };
		case 'get_blog_posts':
			return {
				data: {
					posts: deps.getPosts().map((p) => ({
						slug: p.slug,
						title: p.title,
						description: p.description,
						pubDate: p.pubDate.toISOString(),
						url: `${SITE_ORIGIN}/blog/${p.slug}`,
						markdownUrl: `${SITE_ORIGIN}/blog/${p.slug}.md`
					}))
				}
			};
		case 'get_blog_post': {
			const slug = typeof args.slug === 'string' ? args.slug : '';
			const post = slug ? deps.getPost(slug) : undefined;
			if (!post) return { data: { error: `Unknown blog post slug: ${slug}` }, isError: true };
			return {
				data: {
					slug: post.slug,
					title: post.title,
					description: post.description,
					pubDate: post.pubDate.toISOString(),
					url: `${SITE_ORIGIN}/blog/${post.slug}`,
					markdown: post.markdown
				}
			};
		}
		default:
			return { data: undefined };
	}
}

export function handleMcpRequest(
	msg: unknown,
	deps: McpDataProvider
): Promise<McpDispatchOutcome> {
	return dispatchMcp(msg, {
		info: SERVER_INFO,
		tools: MCP_TOOLS,
		call: (name, args) => callTool(name, args, deps)
	});
}

export async function dispatchMcp(msg: unknown, server: McpServer): Promise<McpDispatchOutcome> {
	if (!isJsonRpcRequest(msg)) {
		return { kind: 'error', id: null, code: -32600, message: 'Invalid Request', status: 400 };
	}

	const { id, method, params } = msg;
	const isNotification = id === undefined;

	if (method === 'notifications/initialized') {
		return { kind: 'notification' };
	}
	if (isNotification) {
		return { kind: 'notification' };
	}

	switch (method) {
		case 'initialize':
			return {
				kind: 'result',
				id,
				result: {
					protocolVersion: PROTOCOL_VERSION,
					capabilities: { tools: {} },
					serverInfo: server.info
				}
			};
		case 'ping':
			return { kind: 'result', id, result: {} };
		case 'tools/list':
			return { kind: 'result', id, result: { tools: server.tools } };
		case 'tools/call': {
			const toolName = typeof params?.name === 'string' ? params.name : undefined;
			const tool = server.tools.find((t) => t.name === toolName);
			if (!tool) {
				return { kind: 'error', id, code: -32602, message: `Unknown tool: ${toolName}`, status: 200 };
			}
			const args =
				params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
					? (params.arguments as Record<string, unknown>)
					: {};
			const { data, isError } = await server.call(tool.name, args);
			return {
				kind: 'result',
				id,
				result: {
					content: [{ type: 'text', text: JSON.stringify(data) }],
					isError: Boolean(isError)
				}
			};
		}
		default:
			return { kind: 'error', id, code: -32601, message: `Method not found: ${method}`, status: 200 };
	}
}

// The HTTP side of one dispatch: a bare 202 for notifications, JSON otherwise.
export function mcpResponse(outcome: McpDispatchOutcome, headers: HeadersInit = {}): Response {
	if (outcome.kind === 'notification') return new Response(null, { status: 202, headers });
	if (outcome.kind === 'error') {
		return Response.json(
			{ jsonrpc: '2.0', id: outcome.id, error: { code: outcome.code, message: outcome.message } },
			{ status: outcome.status, headers }
		);
	}
	return Response.json({ jsonrpc: '2.0', id: outcome.id, result: outcome.result }, { headers });
}

export const MCP_PARSE_ERROR = {
	jsonrpc: '2.0',
	id: null,
	error: { code: -32700, message: 'Parse error' }
} as const;
