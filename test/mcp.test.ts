import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	MCP_TOOLS,
	PROTOCOL_VERSION,
	handleMcpRequest,
	isJsonRpcRequest,
	type McpDataProvider
} from '../src/lib/server/mcp.ts';

const MOCK_PROVIDER: McpDataProvider = {
	getProfile: () => ({ name: 'Martin Kleinberger' }),
	getServices: () => ({ services: [], faqs: [] }),
	getExperience: () => ({ experience: [] }),
	getLinks: () => ({ links: [] }),
	getPosts: () => [
		{
			slug: 'demo-post',
			title: 'Demo Post',
			description: 'Summary',
			pubDate: new Date('2026-12-01T00:00:00Z'),
			markdown: '# Demo'
		}
	],
	getPost: (slug) =>
		slug === 'demo-post'
			? {
					slug: 'demo-post',
					title: 'Demo Post',
					description: 'Summary',
					pubDate: new Date('2026-12-01T00:00:00Z'),
					markdown: '# Demo'
				}
			: undefined
};

test('isJsonRpcRequest rejects arrays, primitives, missing fields, and array params', () => {
	assert.equal(isJsonRpcRequest(null), false);
	assert.equal(isJsonRpcRequest([]), false);
	assert.equal(isJsonRpcRequest({ jsonrpc: '1.0', method: 'ping', id: 1 }), false);
	assert.equal(isJsonRpcRequest({ jsonrpc: '2.0', method: 'ping', id: 1, params: [] }), false);
	assert.equal(isJsonRpcRequest({ jsonrpc: '2.0', method: 'ping', id: 1 }), true);
	assert.equal(isJsonRpcRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }), true);
});

test('handleMcpRequest handles initialize, tools/list, tools/call, notifications, and errors', async () => {
	const init = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, MOCK_PROVIDER);
	assert.equal(init.kind, 'result');
	assert.equal((init.result as { protocolVersion: string }).protocolVersion, PROTOCOL_VERSION);

	const notif = await handleMcpRequest({ jsonrpc: '2.0', method: 'ping' }, MOCK_PROVIDER);
	assert.equal(notif.kind, 'notification');

	const list = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, MOCK_PROVIDER);
	assert.equal(list.kind, 'result');
	assert.equal((list.result as { tools: typeof MCP_TOOLS }).tools.length, MCP_TOOLS.length);

	const postCall = await handleMcpRequest(
		{
			jsonrpc: '2.0',
			id: 3,
			method: 'tools/call',
			params: { name: 'get_blog_post', arguments: { slug: 'demo-post' } }
		},
		MOCK_PROVIDER
	);
	assert.equal(postCall.kind, 'result');
	const postResult = postCall.result as { content: [{ text: string }]; isError: boolean };
	assert.equal(postResult.isError, false);
	assert.equal(JSON.parse(postResult.content[0].text).url, 'https://www.kleinbem.dev/blog/demo-post');

	const missingSlug = await handleMcpRequest(
		{
			jsonrpc: '2.0',
			id: 4,
			method: 'tools/call',
			params: { name: 'get_blog_post', arguments: { slug: 'nope' } }
		},
		MOCK_PROVIDER
	);
	assert.equal(missingSlug.kind, 'result');
	assert.equal((missingSlug.result as { isError: boolean }).isError, true);

	const badTool = await handleMcpRequest(
		{ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'does_not_exist' } },
		MOCK_PROVIDER
	);
	assert.equal(badTool.kind, 'error');
	assert.equal(badTool.code, -32602);

	const badMethod = await handleMcpRequest({ jsonrpc: '2.0', id: 6, method: 'unknown/op' }, MOCK_PROVIDER);
	assert.equal(badMethod.kind, 'error');
	assert.equal(badMethod.code, -32601);
});
