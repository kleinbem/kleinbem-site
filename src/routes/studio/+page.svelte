<script lang="ts">
	import { enhance } from '$app/forms';
	import { badgeClass, cardClass, formatDateTime, primaryButton } from '#lib/studio/ui.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const repoUrl = 'https://github.com/kleinbem/kleinbem-site';
</script>

<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
	<a href="/studio/drafts" class="{cardClass} transition-shadow hover:shadow-elevation-2">
		<p class="text-xs text-muted">Drafts to review</p>
		<p class="mt-1 text-2xl font-semibold text-heading">{data.counts.draft}</p>
	</a>
	<a href="/studio/drafts" class="{cardClass} transition-shadow hover:shadow-elevation-2">
		<p class="text-xs text-muted">Approved, not posted</p>
		<p class="mt-1 text-2xl font-semibold text-heading">{data.counts.approved}</p>
	</a>
	<a href="/studio/spaces" class="{cardClass} transition-shadow hover:shadow-elevation-2">
		<p class="text-xs text-muted">Spaces that need you</p>
		<p class="mt-1 text-2xl font-semibold text-heading">
			{data.spaces.needYou}<span class="text-sm font-normal text-muted"> of {data.spaces.total}</span>
		</p>
	</a>
	<div class={cardClass}>
		<p class="text-xs text-muted">CV</p>
		<p class="mt-1">
			<span class={badgeClass(data.cv.stale ? 'stale' : 'done')}>
				{data.cv.stale ? 'needs a rebuild' : 'up to date'}
			</span>
		</p>
		<p class="mt-2 text-xs text-muted">
			Last build: {formatDateTime(data.cv.reportedAt)}{data.cv.pages ? `, ${data.cv.pages} pages` : ''}
		</p>
	</div>
</div>

{#if data.cv.stale}
	<p class="mt-3 text-xs text-muted">
		The CV is built on your machine, because it adds the private contact data:
		<code class="font-mono">npm run build:cv -- --sync-gdrive</code>
	</p>
{/if}

<h2 class="mt-10 text-lg font-medium text-heading">Queue</h2>
{#if data.queue.length === 0}
	<p class="mt-3 text-sm text-muted">Nothing is waiting for you.</p>
{:else}
	<ul class="mt-3 divide-y divide-line rounded-xl bg-surface shadow-elevation-1">
		{#each data.queue as draft (draft.id)}
			<li>
				<a
					href={`/studio/drafts/${draft.id}`}
					class="flex flex-wrap items-center gap-3 px-5 py-3 text-sm transition-colors hover:bg-surface-high"
				>
					<span class="font-mono text-xs text-muted">#{draft.id}</span>
					<span class="badge badge-muted">{draft.channel}</span>
					<span class="min-w-0 flex-1 truncate text-heading">{draft.title}</span>
					{#if draft.errors > 0}
						<span class="badge badge-danger">{draft.errors} to fix</span>
					{/if}
					<span class={badgeClass(draft.status)}>{draft.status}</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<div class="mt-10 flex flex-wrap items-baseline justify-between gap-2">
	<h2 class="text-lg font-medium text-heading">Profile sync</h2>
	<p class="text-xs text-muted">
		{#if data.sync}
			Last sync {formatDateTime(data.sync.receivedAt)}:
			<span class={badgeClass(data.sync.overall)}>{data.sync.overall}</span>
			{#if data.sync.runUrl}
				· <a class="underline hover:text-heading" href={data.sync.runUrl} rel="noreferrer">run</a>
			{/if}
		{:else}
			No sync result yet.
		{/if}
	</p>
</div>

<p class="mt-3 text-xs text-muted">
	<a class="underline hover:text-heading" href="/studio/spaces">Result per space</a>
	·
	<a class="underline hover:text-heading" href={`${repoUrl}/actions/workflows/sync-profiles.yaml`}>
		Run the profile sync
	</a>
	·
	<a class="underline hover:text-heading" href={`${repoUrl}/pulls`}>Open pull requests</a>
</p>

<h2 class="mt-10 text-lg font-medium text-heading">Rules for the weekly routine</h2>
<form method="POST" action="?/settings" use:enhance class="{cardClass} mt-3 grid gap-4">
	<fieldset class="grid gap-2">
		<legend class="text-sm font-medium text-heading">May run without asking</legend>
		<p class="text-xs text-muted">
			Only steps that can be undone and publish nothing. Posting always waits for your approval.
		</p>
		{#each data.autoActions as action (action.id)}
			<label class="flex items-start gap-2 text-sm">
				<input
					type="checkbox"
					name="autoAction"
					value={action.id}
					class="mt-0.5"
					checked={data.settings.autoActions.some((enabled) => enabled === action.id)}
				/>
				{action.label}
			</label>
		{/each}
	</fieldset>

	<label class="flex items-start gap-2 text-sm">
		<input
			type="checkbox"
			name="sitePromotion"
			class="mt-0.5"
			checked={data.settings.sitePromotion}
		/>
		<span>
			Drafts may link kleinbem.dev
			<span class="block text-xs text-muted">
				Off while the site is being built up: drafts that link it get a warning.
			</span>
		</span>
	</label>

	<div class="flex items-center gap-3">
		<button class={primaryButton}>Save</button>
		{#if form?.saved}
			<p class="text-xs text-muted" role="status">Saved.</p>
		{/if}
	</div>
</form>
