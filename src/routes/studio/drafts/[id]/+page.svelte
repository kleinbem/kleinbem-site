<script lang="ts">
	import { enhance } from '$app/forms';
	import CopyButton from '#lib/components/studio/CopyButton.svelte';
	import {
		badgeClass,
		cardClass,
		formatDateTime,
		inputClass,
		labelClass,
		primaryButton,
		quietButton
	} from '#lib/studio/ui.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const draft = $derived(data.draft);
	const errors = $derived(data.issues.filter((issue) => issue.severity === 'error'));
	const warnings = $derived(data.issues.filter((issue) => issue.severity === 'warning'));
	// After a failed save the form shows what was typed, not what is stored.
	const typed = $derived(form && 'values' in form ? form.values : undefined);

	// Opens the platform's own composer. Nothing is sent from here.
	function composeUrl(post: string): string | null {
		if (draft.channel === 'x') return `https://x.com/intent/post?text=${encodeURIComponent(post)}`;
		if (draft.channel === 'linkedin') return 'https://www.linkedin.com/feed/?shareActive=true';
		return null;
	}
</script>

<p class="text-sm">
	<a class="text-muted hover:text-heading" href="/studio/drafts">← Drafts</a>
</p>

<header class="mt-3 flex flex-wrap items-center gap-3">
	<span class="font-mono text-sm text-muted">#{draft.id}</span>
	<h2 class="min-w-0 flex-1 text-xl font-medium text-heading">{draft.title}</h2>
	<span class="badge badge-muted">{data.channel.label}</span>
	<span class={badgeClass(draft.status)}>{draft.status}</span>
</header>
<p class="mt-1 text-xs text-muted">
	Filed by the {draft.createdBy} on {formatDateTime(draft.createdAt)}{draft.origin
		? ` for ${draft.origin}`
		: ''}{draft.decidedAt ? ` · decided ${formatDateTime(draft.decidedAt)}` : ''}
</p>

{#if form?.error}
	<p role="alert" class="mt-4 text-sm text-status-danger">{form.error}</p>
{/if}

{#if data.issues.length > 0}
	<ul class="{cardClass} mt-5 grid gap-2 text-sm">
		{#each errors as issue (issue.code + issue.message)}
			<li class="flex items-start gap-2">
				<span class="badge badge-danger">fix</span>
				<span>{issue.message}</span>
			</li>
		{/each}
		{#each warnings as issue (issue.code + issue.message)}
			<li class="flex items-start gap-2">
				<span class="badge badge-warning">check</span>
				<span>{issue.message}</span>
			</li>
		{/each}
	</ul>
{/if}

<h3 class="mt-8 text-sm font-medium text-heading">
	{data.posts.length > 1 ? `Thread of ${data.posts.length} posts` : 'Post'}
</h3>
<ol class="mt-3 grid gap-3">
	{#each data.posts as post, index (index)}
		{@const link = composeUrl(post.text)}
		<li class={cardClass}>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<span
					class="font-mono text-xs {data.channel.limit !== null && post.length > data.channel.limit
						? 'text-status-danger'
						: 'text-muted'}"
				>
					{data.posts.length > 1 ? `${index + 1}/${data.posts.length} · ` : ''}{post.length}{data
						.channel.limit !== null
						? `/${data.channel.limit}`
						: ''} characters
				</span>
				{#if draft.status === 'approved'}
					<span class="flex flex-wrap gap-2">
						<CopyButton text={post.text} />
						{#if link}
							<a class={quietButton} href={link} target="_blank" rel="noopener noreferrer">
								Open {data.channel.label}
							</a>
						{/if}
					</span>
				{/if}
			</div>
			<p class="mt-3 whitespace-pre-wrap text-sm text-fg">{post.text}</p>
		</li>
	{/each}
</ol>
{#if draft.status === 'draft'}
	<p class="mt-2 text-xs text-muted">Copy and compose links appear once the draft is approved.</p>
{/if}

{#if draft.sources.length > 0}
	<h3 class="mt-8 text-sm font-medium text-heading">Sources</h3>
	<ul class="mt-2 grid gap-1 text-sm">
		{#each draft.sources as source (source)}
			<li>
				<a class="break-all text-accent hover:underline" href={source} rel="noreferrer">{source}</a>
			</li>
		{/each}
	</ul>
{/if}

<div class="mt-8 flex flex-wrap items-end gap-3">
	{#if draft.status === 'draft'}
		<form method="POST" action="?/approve" use:enhance>
			<input type="hidden" name="revision" value={draft.revision} />
			<button class={primaryButton} disabled={errors.length > 0}>Approve</button>
		</form>
	{/if}
	{#if draft.status === 'approved'}
		<form method="POST" action="?/post" use:enhance class="flex flex-wrap items-end gap-2">
			<input type="hidden" name="revision" value={draft.revision} />
			<div>
				<label for="postedUrl" class={labelClass}>Link to the post (optional)</label>
				<input
					id="postedUrl"
					name="postedUrl"
					type="url"
					class="{inputClass} sm:w-80"
					placeholder="https://"
				/>
			</div>
			<button class={primaryButton}>Mark as posted</button>
		</form>
	{/if}
	{#if draft.status === 'draft' || draft.status === 'approved'}
		<form method="POST" action="?/reject" use:enhance>
			<input type="hidden" name="revision" value={draft.revision} />
			<button class={quietButton}>Reject</button>
		</form>
	{/if}
	{#if draft.status === 'approved' || draft.status === 'rejected'}
		<form method="POST" action="?/reopen" use:enhance>
			<input type="hidden" name="revision" value={draft.revision} />
			<button class={quietButton}>Back to draft</button>
		</form>
	{/if}
</div>

{#if draft.postedUrl}
	<p class="mt-4 text-sm">
		Posted:
		<a class="break-all text-accent hover:underline" href={draft.postedUrl} rel="noreferrer">
			{draft.postedUrl}
		</a>
	</p>
{/if}

{#if data.editable}
	<details class="{cardClass} mt-10" open={typed !== undefined}>
		<summary class="cursor-pointer font-medium text-heading">Edit</summary>
		<!-- reset: false keeps the fields as typed; the page reloads the stored text anyway. -->
		<form
			method="POST"
			action="?/save"
			class="mt-4 grid gap-4"
			use:enhance={() =>
				({ update }) =>
					update({ reset: false })}
		>
			{#if draft.status !== 'draft'}
				<p class="text-xs text-muted">Saving puts the draft back to "draft": changed text needs a new approval.</p>
			{/if}
			<div class="grid gap-4 sm:grid-cols-[10rem_1fr]">
				<div>
					<label for="channel" class={labelClass}>Channel</label>
					<select id="channel" name="channel" class={inputClass} value={typed?.channel ?? draft.channel}>
						{#each data.channels as channel (channel.id)}
							<option value={channel.id}>{channel.label}</option>
						{/each}
					</select>
				</div>
				<div>
					<label for="title" class={labelClass}>Title (for the queue, not posted)</label>
					<input
						id="title"
						name="title"
						required
						maxlength="200"
						class={inputClass}
						value={typed?.title ?? draft.title}
					/>
				</div>
			</div>
			<div>
				<label for="body" class={labelClass}>
					Text. X threads: put a line with only --- between posts.
				</label>
				<textarea
					id="body"
					name="body"
					required
					rows="12"
					class={inputClass}
					value={typed?.body ?? draft.body}
				></textarea>
			</div>
			<div>
				<label for="sources" class={labelClass}>
					Sources that prove the numbers, one https link per line
				</label>
				<textarea
					id="sources"
					name="sources"
					rows="3"
					class={inputClass}
					value={typed?.sources ?? draft.sources.join('\n')}
				></textarea>
			</div>
			<input type="hidden" name="origin" value={draft.origin} />
			<input type="hidden" name="revision" value={draft.revision} />
			<button class={primaryButton}>Save</button>
		</form>
	</details>
{/if}
