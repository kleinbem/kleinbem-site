<script lang="ts">
	import Seo from '#lib/components/Seo.svelte';
	import LinksHub from '#lib/components/LinksHub.svelte';
	import ContactForm from '#lib/components/ContactForm.svelte';
	import { site } from '#lib/data/site.js';
	import { links } from '#lib/data/links.js';
	import { skills } from '#lib/data/experience.js';
	import { onMount } from 'svelte';

	// The page is prerendered, so whether the form can send is asked at runtime.
	let formEnabled = $state(false);
	onMount(async () => {
		try {
			const res = await fetch('/api/contact');
			formEnabled = res.ok && ((await res.json()) as { enabled?: boolean }).enabled === true;
		} catch (err) {
			console.error('contact form status check failed', err);
		}
	});
	const featured = [
		{
			title: 'layerstream-plugin',
			metric: '32B on 8 GB · 0 MiB swap',
			summary:
				'Zero-patch O_DIRECT layer streaming and TinyLFU MoE caching for stock llama.cpp, measured across 130 INA3221 hardware power runs on Jetson Orin Nano.',
			href: '/blog/layerstream-orin-nano-benchmarks',
			cta: 'Read benchmarks'
		},
		{
			title: 'mesh-distill-plugin',
			metric: '18× pass rate · 2.53 GiB',
			summary:
				'Pure-Rust Mesh-LLM v3 trainer distilling a 35B MoE mesh into a local 4B GGUF with 0 MB idle VRAM and instant inference preemption.',
			href: '/blog/mesh-distill-plugin-orin-nano',
			cta: 'Read write-up'
		},
		{
			title: 'Declarative NixOS & Fleet IaC',
			metric: 'NixOS · OpenTofu · Rust',
			summary:
				'Production platform engineering, edge inference deployment, and declarative Linux fleet tooling (nix-gantry, nix-detour, nix-surveyor).',
			href: '/services',
			cta: 'Explore services'
		}
	];
</script>

<Seo />

<section class="hero-glow border-b border-line">
	<div class="mx-auto max-w-3xl px-6 pt-20 pb-16">
		<div class="flex flex-col-reverse items-start justify-between gap-6 sm:flex-row sm:items-center">
			<div>
				<p class="mb-4 font-mono text-xs uppercase tracking-[0.2em] text-accent-soft-fg">
					{site.location}
				</p>
				<h1 class="text-4xl font-semibold leading-[1.1] tracking-tight text-heading sm:text-5xl">
					{site.name}
				</h1>
				<p class="mt-4 max-w-2xl text-xl leading-snug text-fg">
					{site.role}
				</p>
			</div>
			<img
				src="/avatar.jpg"
				alt={site.name}
				width="112"
				height="112"
				fetchpriority="high"
				class="h-24 w-24 shrink-0 rounded-full border border-outline object-cover shadow-elevation-1 sm:h-28 sm:w-28"
			/>
		</div>
		<p class="mt-6 max-w-2xl text-[15px] leading-relaxed text-muted">
			{site.bio}
		</p>

		<div class="mt-8 flex flex-wrap gap-3">
			<a
				href={`mailto:${site.email}`}
				class="inline-flex items-center rounded-full bg-accent px-6 py-2.5 text-sm font-medium text-accent-fg transition-[background-color,box-shadow] hover:bg-accent-hover hover:shadow-elevation-1"
			>
				Get in touch
			</a>
			<a
				href="/services"
				class="inline-flex items-center rounded-full border border-outline px-6 py-2.5 text-sm font-medium text-accent-soft-fg transition-colors hover:bg-accent-soft"
			>
				View services
			</a>
		</div>

		<ul class="mt-10 flex flex-wrap gap-2">
			{#each skills as skill (skill)}
				<li class="rounded-lg border border-outline px-3 py-1.5 text-xs text-muted">
					{skill}
				</li>
			{/each}
		</ul>
	</div>
</section>

<section class="mx-auto max-w-3xl px-6 pt-12 pb-4">
	<div class="mb-5 flex items-baseline justify-between">
		<h2 class="font-mono text-xs uppercase tracking-[0.2em] text-muted">Selected Work</h2>
		<a href="/blog" class="text-xs text-muted transition-colors hover:text-heading">All posts &rarr;</a>
	</div>
	<div class="grid gap-4 sm:grid-cols-3">
		{#each featured as item (item.title)}
			<a
				href={item.href}
				class="group flex flex-col justify-between rounded-xl bg-surface p-5 shadow-elevation-1 transition-shadow hover:shadow-elevation-2"
			>
				<div>
					<p class="font-mono text-[11px] text-accent-soft-fg">{item.metric}</p>
					<h3 class="mt-1.5 font-medium text-heading group-hover:text-accent-soft-fg">{item.title}</h3>
					<p class="mt-2 text-xs leading-relaxed text-muted">{item.summary}</p>
				</div>
				<span class="mt-4 text-xs font-medium text-muted transition-colors group-hover:text-heading">
					{item.cta} &rarr;
				</span>
			</a>
		{/each}
	</div>
</section>

<section class="mx-auto max-w-3xl px-6 py-12">
	<h2 class="mb-5 font-mono text-xs uppercase tracking-[0.2em] text-muted">Links</h2>
	<LinksHub {links} />
</section>

<section id="contact" class="mx-auto max-w-3xl scroll-mt-20 border-t border-line px-6 py-12">
	<h2 class="mb-5 font-mono text-xs uppercase tracking-[0.2em] text-muted">Contact</h2>
	<p class="max-w-2xl text-[15px] leading-relaxed text-muted">
		Interested in working together, or hiring? {formEnabled
			? 'Send a message below, or reach out directly at'
			: 'Reach out directly at'}
		<a
			href={`mailto:${site.email}`}
			class="font-medium text-heading underline decoration-line underline-offset-4 transition-colors hover:decoration-accent"
		>
			{site.email}</a
		>.
	</p>
	{#if formEnabled}
		<div class="mt-6 max-w-md">
			<ContactForm email={site.email} />
		</div>
	{/if}
</section>
