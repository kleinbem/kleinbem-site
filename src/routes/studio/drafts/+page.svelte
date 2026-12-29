<script lang="ts">
	import {
		badgeClass,
		cardClass,
		formatDateTime,
		inputClass,
		labelClass,
		primaryButton
	} from '#lib/studio/ui.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const channelQuery = $derived(data.channel ? `&channel=${data.channel.id}` : '');
</script>

<nav class="flex gap-1 text-sm" aria-label="Draft status">
	{#each data.views as view (view)}
		<a
			href={`/studio/drafts?view=${view}${channelQuery}`}
			aria-current={data.view === view ? 'page' : undefined}
			class="rounded-full px-3 py-1 capitalize transition-colors {data.view === view
				? 'bg-surface-high font-medium text-heading'
				: 'text-muted hover:text-heading'}"
		>
			{view}
		</a>
	{/each}
</nav>

{#if data.channel}
	<p class="mt-3 text-xs text-muted">
		Only {data.channel.label}.
		<a class="underline hover:text-heading" href={`/studio/drafts?view=${data.view}`}>
			Show all channels
		</a>
	</p>
{/if}

{#if data.drafts.length === 0}
	<p class="mt-5 text-sm text-muted">No drafts here.</p>
{:else}
	<ul class="mt-4 divide-y divide-line rounded-xl bg-surface shadow-elevation-1">
		{#each data.drafts as draft (draft.id)}
			<li>
				<a
					href={`/studio/drafts/${draft.id}`}
					class="flex flex-wrap items-center gap-3 px-5 py-3 text-sm transition-colors hover:bg-surface-high"
				>
					<span class="font-mono text-xs text-muted">#{draft.id}</span>
					<span class="badge badge-muted">{draft.channel}</span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-heading">{draft.title}</span>
						<span class="block truncate text-xs text-muted">
							by the {draft.createdBy}{draft.origin ? ` · ${draft.origin}` : ''} ·
							{formatDateTime(draft.updatedAt)}
						</span>
					</span>
					{#if draft.errors > 0}
						<span class="badge badge-danger">{draft.errors} to fix</span>
					{/if}
					<span class={badgeClass(draft.status)}>{draft.status}</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<details class="{cardClass} mt-8" open={form?.error !== undefined}>
	<summary class="cursor-pointer font-medium text-heading">New draft</summary>
	<form method="POST" action="?/create" class="mt-4 grid gap-4">
		{#if form?.error}
			<p role="alert" class="text-sm text-status-danger">{form.error}</p>
		{/if}
		<div class="grid gap-4 sm:grid-cols-[10rem_1fr]">
			<div>
				<label for="channel" class={labelClass}>Channel</label>
				<select id="channel" name="channel" class={inputClass} value={form?.values.channel ?? 'x'}>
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
					value={form?.values.title ?? ''}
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
				rows="8"
				class={inputClass}
				value={form?.values.body ?? ''}
			></textarea>
		</div>
		<div>
			<label for="sources" class={labelClass}>
				Sources that prove the numbers, one https link per line
			</label>
			<textarea
				id="sources"
				name="sources"
				rows="2"
				class={inputClass}
				value={form?.values.sources ?? ''}
			></textarea>
		</div>
		<button class={primaryButton}>Create draft</button>
	</form>
</details>
