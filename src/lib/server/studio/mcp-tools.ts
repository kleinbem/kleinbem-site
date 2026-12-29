// MCP tools for agents that coordinate the brand. There is no tool to
// approve, reject or post: deciding is done in the browser, by the owner.
import type { McpTool, McpToolResult } from '../mcp.ts';
import { CHANNELS, isChannel, type Actor, type Draft, type DraftStatus } from './drafts.ts';
import { editDraft, fileDraft, overview, AUTO_ACTIONS } from './service.ts';
import type { SqlDatabase } from './sql.ts';
import { getDraft, listDrafts, saveCvBuild } from './store.ts';

const draftProperties = {
	channel: { type: 'string', enum: Object.keys(CHANNELS) },
	title: { type: 'string', description: 'Short label for the queue, not posted.' },
	body: {
		type: 'string',
		description:
			'The text to post. X threads: separate posts with a line holding only "---". Write [GAP: what is missing] for any fact you cannot verify.'
	},
	sources: {
		type: 'array',
		items: { type: 'string' },
		description: 'https links (repo, benchmark, HF dataset) that prove every number in the body.'
	},
	origin: {
		type: 'string',
		description:
			'What this answers, e.g. "blog:<slug>" or "release:<repo>@<tag>". Filing again for the same origin and channel returns the existing draft.'
	}
} as const;

export const STUDIO_TOOLS: readonly McpTool[] = [
	{
		name: 'studio_status',
		description:
			'Brand Studio overview: latest profile-sync result per platform, manual-profile checklist, draft queue, CV build state, and which auto-actions the owner has switched on.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	{
		name: 'studio_list_drafts',
		description: 'List drafts, newest first, optionally by status or channel.',
		inputSchema: {
			type: 'object',
			properties: {
				status: { type: 'string', enum: ['draft', 'approved', 'posted', 'rejected'] },
				channel: draftProperties.channel
			},
			additionalProperties: false
		}
	},
	{
		name: 'studio_get_draft',
		description: 'Get one draft by id.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer' } },
			required: ['id'],
			additionalProperties: false
		}
	},
	{
		name: 'studio_file_draft',
		description:
			'File a post draft for the owner to review. Nothing is published; the result lists lint issues to fix.',
		inputSchema: {
			type: 'object',
			properties: draftProperties,
			required: ['channel', 'title', 'body'],
			additionalProperties: false
		}
	},
	{
		name: 'studio_update_draft',
		description:
			'Replace the content of a draft that has not been decided on yet. Pass the revision you read: the edit is refused if the draft changed since. The origin stays as filed.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer' },
				revision: { type: 'integer', description: 'The draft revision this edit is based on.' },
				channel: draftProperties.channel,
				title: draftProperties.title,
				body: draftProperties.body,
				sources: draftProperties.sources
			},
			required: ['id', 'revision', 'channel', 'title', 'body'],
			additionalProperties: false
		}
	},
	{
		name: 'studio_report_cv_build',
		description:
			'Record a finished local CV build. Pass cv.ssotHash from studio_status as read before the build, and the page count of the PDF.',
		inputSchema: {
			type: 'object',
			properties: {
				ssot_hash: { type: 'string' },
				pages: { type: 'integer' },
				note: { type: 'string' }
			},
			required: ['ssot_hash', 'pages'],
			additionalProperties: false
		}
	}
];

const DRAFT_STATUSES: readonly DraftStatus[] = ['draft', 'approved', 'posted', 'rejected'];

function isDraftStatus(value: unknown): value is DraftStatus {
	return typeof value === 'string' && (DRAFT_STATUSES as readonly string[]).includes(value);
}

function summary(draft: Draft) {
	return {
		id: draft.id,
		channel: draft.channel,
		title: draft.title,
		status: draft.status,
		revision: draft.revision,
		origin: draft.origin,
		createdBy: draft.createdBy,
		updatedAt: draft.updatedAt
	};
}

const error = (message: string): McpToolResult => ({ data: { error: message }, isError: true });

export async function callStudioTool(
	name: string,
	args: Record<string, unknown>,
	context: { readonly db: SqlDatabase; readonly actor: Actor; readonly now: Date }
): Promise<McpToolResult> {
	const { db, actor, now } = context;
	switch (name) {
		case 'studio_status': {
			const state = await overview(db);
			return {
				data: {
					sync: state.sync,
					checklist: state.checklist.map((entry) => ({
						platform: entry.platform.id,
						name: entry.platform.name,
						sync: entry.platform.sync,
						state: entry.state,
						doneAt: entry.doneAt
					})),
					drafts: { counts: state.draftCounts, queue: state.queue.map(summary) },
					cv: state.cv,
					settings: state.settings,
					autoActionCatalogue: AUTO_ACTIONS,
					channels: CHANNELS
				}
			};
		}
		case 'studio_list_drafts': {
			if (args.status !== undefined && !isDraftStatus(args.status)) return error('unknown status');
			if (args.channel !== undefined && !isChannel(args.channel)) return error('unknown channel');
			const drafts = await listDrafts(db, {
				statuses: args.status === undefined ? undefined : [args.status],
				channel: args.channel
			});
			return { data: { drafts: drafts.map(summary) } };
		}
		case 'studio_get_draft': {
			if (typeof args.id !== 'number') return error('id must be a number');
			const draft = await getDraft(db, args.id);
			return draft ? { data: draft } : error(`no draft ${args.id}`);
		}
		case 'studio_file_draft': {
			const filed = await fileDraft(db, actor, args, now);
			return filed.ok ? { data: filed.value } : error(filed.error);
		}
		case 'studio_update_draft': {
			if (typeof args.id !== 'number') return error('id must be a number');
			if (typeof args.revision !== 'number') {
				return error('revision must be the revision of the draft as you read it');
			}
			const edited = await editDraft(db, actor, args.id, args, now, args.revision);
			return edited.ok ? { data: edited.value } : error(edited.error);
		}
		case 'studio_report_cv_build': {
			const { ssot_hash: ssotHash, pages, note = '' } = args;
			if (typeof ssotHash !== 'string' || !/^[0-9a-f]{64}$/.test(ssotHash)) {
				return error('ssot_hash must be the 64-character hash from studio_status');
			}
			if (typeof pages !== 'number' || !Number.isInteger(pages) || pages < 1 || pages > 20) {
				return error('pages must be a whole number between 1 and 20');
			}
			if (typeof note !== 'string' || note.length > 500) return error('note is too long');
			await saveCvBuild(db, { ssotHash, pages, note }, now);
			return { data: { recorded: true } };
		}
		default:
			return error(`unknown tool: ${name}`);
	}
}
