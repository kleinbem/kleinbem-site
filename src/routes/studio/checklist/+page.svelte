<script lang="ts">
	import { enhance } from '$app/forms';
	import CopyButton from '#lib/components/studio/CopyButton.svelte';
	import {
		badgeClass,
		cardClass,
		formatDateTime,
		primaryButton,
		quietButton
	} from '#lib/studio/ui.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const manual = $derived(data.entries.filter((entry) => entry.kind === 'manual'));
	const synced = $derived(data.entries.filter((entry) => entry.kind === 'api'));
</script>

<p class="max-w-2xl text-sm text-muted">
	Profiles no API can write. Open the page, paste each field, then mark it done. When the copy in
	the repo changes, the entry turns stale by itself.
</p>

{#if form?.error}
	<p role="alert" class="mt-4 text-sm text-status-danger">{form.error}</p>
{/if}

{#snippet fieldList(fields: (typeof data.entries)[number]['fields'])}
	<dl class="mt-4 grid gap-4">
		{#each fields as field (field.id)}
			<div>
				<dt class="flex flex-wrap items-center justify-between gap-2">
					<span class="text-xs font-medium text-muted">
						{field.label}
						<span
							class="font-mono {field.maxLength !== null && field.length > field.maxLength
								? 'text-status-danger'
								: ''}"
						>
							· {field.length}{field.maxLength !== null ? `/${field.maxLength}` : ''}
						</span>
					</span>
					<CopyButton text={field.text} />
				</dt>
				<dd
					class="mt-1.5 max-h-64 overflow-y-auto whitespace-pre-wrap rounded bg-bg p-3 text-sm text-fg"
				>
					{field.text}
				</dd>
			</div>
		{/each}
	</dl>
{/snippet}

<div class="mt-6 grid gap-5">
	{#each manual as entry (entry.id)}
		<article id={entry.id} class="{cardClass} scroll-mt-24">
			<header class="flex flex-wrap items-center justify-between gap-3">
				<h2 class="font-medium text-heading">{entry.name}</h2>
				<div class="flex flex-wrap items-center gap-2">
					<span class={badgeClass(entry.state)}>{entry.state}</span>
					{#if entry.doneAt}
						<span class="text-xs text-muted">pasted {formatDateTime(entry.doneAt)}</span>
					{/if}
					<a class={quietButton} href={entry.editUrl} target="_blank" rel="noopener noreferrer">
						Open
					</a>
				</div>
			</header>

			{#if entry.steps.length > 0}
				<ol class="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted">
					{#each entry.steps as step, index (index)}
						<li>{step}</li>
					{/each}
				</ol>
			{/if}

			{@render fieldList(entry.fields)}

			<div class="mt-5 flex gap-2">
				{#if entry.state !== 'done'}
					<form method="POST" action="?/done" use:enhance>
						<input type="hidden" name="platform" value={entry.id} />
						<input type="hidden" name="hash" value={entry.hash} />
						<button class={primaryButton}>Mark done</button>
					</form>
				{/if}
				{#if entry.state !== 'todo'}
					<form method="POST" action="?/undo" use:enhance>
						<input type="hidden" name="platform" value={entry.id} />
						<button class={quietButton}>Mark not done</button>
					</form>
				{/if}
			</div>
		</article>
	{/each}
</div>

<h2 class="mt-10 text-lg font-medium text-heading">Kept in step by the sync job</h2>
<p class="mt-1 text-sm text-muted">Nothing to paste here. The copy is shown for reference.</p>
<div class="mt-4 grid gap-3">
	{#each synced as entry (entry.id)}
		<details id={entry.id} class="{cardClass} scroll-mt-24">
			<summary class="cursor-pointer font-medium text-heading">{entry.name}</summary>
			{@render fieldList(entry.fields)}
		</details>
	{/each}
</div>
