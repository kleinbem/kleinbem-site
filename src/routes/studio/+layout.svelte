<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import type { LayoutData } from './$types';

	let { data, children }: { data: LayoutData; children: Snippet } = $props();

	const tabs = [
		{ href: '/studio', label: 'Overview' },
		{ href: '/studio/spaces', label: 'Spaces' },
		{ href: '/studio/drafts', label: 'Drafts' },
		{ href: '/studio/checklist', label: 'Copy to paste' }
	];

	const path = $derived(page.url.pathname.replace(/\/$/, ''));
	const isActive = (href: string) => (href === '/studio' ? path === href : path.startsWith(href));
</script>

<svelte:head>
	<title>Brand Studio</title>
	<meta name="robots" content="noindex, nofollow" />
	<!-- Lets the Studio be installed as its own app window. -->
	<link rel="manifest" href="/studio.webmanifest" />
</svelte:head>

<section class="mx-auto max-w-5xl px-6 pt-10 pb-12">
	<div class="flex flex-wrap items-baseline justify-between gap-2">
		<h1 class="text-2xl font-semibold tracking-tight text-heading">Brand Studio</h1>
		<p class="text-xs text-muted">Private · signed in as {data.owner}</p>
	</div>

	<nav class="mt-5 flex gap-1 border-b border-line pb-3 text-sm" aria-label="Brand Studio">
		{#each tabs as tab (tab.href)}
			<a
				href={tab.href}
				aria-current={isActive(tab.href) ? 'page' : undefined}
				class="rounded-full px-3 py-1.5 transition-colors {isActive(tab.href)
					? 'bg-accent-soft font-medium text-accent-soft-fg'
					: 'text-muted hover:bg-surface-high hover:text-heading'}"
			>
				{tab.label}
			</a>
		{/each}
	</nav>

	<div class="mt-8">
		{@render children()}
	</div>
</section>
