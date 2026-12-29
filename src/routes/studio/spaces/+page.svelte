<script lang="ts">
	import { badgeClass, cardClass, formatDateTime, quietButton } from '#lib/studio/ui.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const needYou = $derived(data.spaces.filter((space) => space.needsYou).length);
</script>

<div class="flex flex-wrap items-baseline justify-between gap-2">
	<p class="text-sm text-muted">
		{#if needYou === 0}
			Every space is in step.
		{:else}
			{needYou} of {data.spaces.length} spaces need you. They come first.
		{/if}
	</p>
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

<ul class="mt-5 grid gap-4 sm:grid-cols-2">
	{#each data.spaces as space (space.id)}
		<li class="{cardClass} flex flex-col gap-3">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h2 class="font-medium text-heading">{space.name}</h2>
				<div class="flex flex-wrap items-center gap-1.5">
					{#if space.sync}
						<span class={badgeClass(space.sync.status)} title="Last profile sync">
							sync: {space.sync.status}
						</span>
					{/if}
					{#if space.pasted}
						<a
							href={`/studio/checklist#${space.id}`}
							class={badgeClass(space.pasted.state)}
							title={space.pasted.at ? `Pasted ${formatDateTime(space.pasted.at)}` : 'Not pasted yet'}
						>
							copy: {space.pasted.state}
						</a>
					{/if}
				</div>
			</div>

			{#if space.sync && space.sync.notes.length > 0}
				<ul class="space-y-1 text-xs text-muted">
					{#each space.sync.notes as note, index (index)}
						<li>{note}</li>
					{/each}
				</ul>
			{/if}

			<div class="mt-auto flex flex-wrap gap-2">
				{#if space.profileUrl}
					<a class={quietButton} href={space.profileUrl} target="_blank" rel="noopener noreferrer">
						View
					</a>
				{/if}
				<a class={quietButton} href={space.editUrl} target="_blank" rel="noopener noreferrer">
					Edit
				</a>
				<a class={quietButton} href={`/studio/checklist#${space.id}`}>
					{space.kind === 'manual' ? 'Copy to paste' : 'Copy'}
				</a>
				{#if space.drafts}
					<a class={quietButton} href={`/studio/drafts?channel=${space.drafts.channel}`}>
						Drafts
						{#if space.drafts.toReview + space.drafts.toPost > 0}
							<span class="ml-1.5 text-xs text-muted">
								{space.drafts.toReview} to review · {space.drafts.toPost} to post
							</span>
						{/if}
					</a>
				{/if}
			</div>
		</li>
	{/each}
</ul>

{#if data.syncOnly.length > 0}
	<h2 class="mt-10 text-lg font-medium text-heading">Also checked by the sync</h2>
	<ul class="mt-3 divide-y divide-line rounded-xl bg-surface shadow-elevation-1">
		{#each data.syncOnly as item (item.id)}
			<li class="flex flex-wrap items-start gap-3 px-5 py-3 text-sm">
				<span class="text-heading">{item.id}</span>
				<span class={badgeClass(item.status)}>{item.status}</span>
				<span class="min-w-0 flex-1 text-xs text-muted">
					{#each item.notes as note, index (index)}
						<span class="block">{note}</span>
					{/each}
				</span>
			</li>
		{/each}
	</ul>
{/if}

{#if data.others.length > 0}
	<h2 class="mt-10 text-lg font-medium text-heading">Other public places</h2>
	<p class="mt-1 text-sm text-muted">Linked from the site, with no profile copy to keep in step.</p>
	<ul class="mt-3 divide-y divide-line rounded-xl bg-surface shadow-elevation-1">
		{#each data.others as place (place.url)}
			<li>
				<a
					href={place.url}
					target="_blank"
					rel="noopener noreferrer"
					class="flex flex-wrap items-baseline gap-3 px-5 py-3 text-sm transition-colors hover:bg-surface-high"
				>
					<span class="text-heading">{place.label}</span>
					<span class="min-w-0 flex-1 truncate text-xs text-muted">{place.hint}</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}
