<script lang="ts">
	import Seo from '#lib/components/Seo.svelte';
	import { site } from '#lib/data/site.js';
	import {
		certifications,
		education,
		experience,
		languages,
		skills
	} from '#lib/data/experience.js';
</script>

<Seo
	title={`Experience — ${site.name}`}
	description={`Systems, local AI, and infrastructure engineering experience, education, and credentials of ${site.name}.`}
/>

<section class="mx-auto max-w-3xl px-6 pt-16 pb-12">
	<h1 class="text-3xl font-semibold tracking-tight text-heading sm:text-4xl">Experience</h1>
	<p class="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted">
		Open-source systems, local AI inference, and 20+ years of enterprise architecture and multi-cloud
		platform delivery.
	</p>

	<ul class="mt-8 flex flex-wrap gap-2">
		{#each skills as skill (skill)}
			<li class="rounded-lg border border-outline px-3 py-1.5 text-xs text-muted">
				{skill}
			</li>
		{/each}
	</ul>

	{#if experience.length > 0}
		<ol class="mt-12 space-y-10">
			{#each experience as role (`${role.org}-${role.period}`)}
				<li class="relative border-l border-line pl-6">
					<span
						class="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full bg-accent"
						aria-hidden="true"
					></span>
					<div class="flex flex-wrap items-baseline gap-x-3">
						<h2 class="font-medium text-heading">{role.title}</h2>
						<span class="text-sm text-muted">{role.org}</span>
						<span class="ml-auto font-mono text-xs text-muted">{role.period}</span>
					</div>
					<p class="mt-2 text-sm leading-relaxed text-fg">{role.summary}</p>
					<ul class="mt-3 space-y-1.5 text-sm text-muted">
						{#each role.highlights as h (h)}
							<li
								class="relative pl-4 before:absolute before:left-0 before:text-accent before:content-['—']"
							>
								{h}
							</li>
						{/each}
					</ul>
				</li>
			{/each}
		</ol>
	{/if}

	<div class="mt-16 border-t border-line pt-10">
		<h2 class="font-mono text-xs uppercase tracking-[0.2em] text-muted">Education</h2>
		<ul class="mt-5 space-y-4">
			{#each education as edu (edu.institution)}
				<li class="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between">
					<div>
						<span class="text-sm font-medium text-heading">{edu.degree}</span>
						<span class="text-sm text-muted"> — {edu.institution}, {edu.location}</span>
						{#if edu.focus}
							<p class="mt-0.5 text-xs text-muted">{edu.focus}</p>
						{/if}
					</div>
					<span class="font-mono text-xs text-muted">{edu.period}</span>
				</li>
			{/each}
		</ul>
	</div>

	<div class="mt-12 border-t border-line pt-10">
		<h2 class="font-mono text-xs uppercase tracking-[0.2em] text-muted">
			Selected Certifications &amp; Recognition
		</h2>
		<ul class="mt-5 space-y-2.5 text-sm">
			{#each certifications as cert (cert.name)}
				<li class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
					<div>
						{#if cert.url}
							<a
								href={cert.url}
								target="_blank"
								rel="noopener noreferrer"
								class="font-medium text-heading underline decoration-line underline-offset-4 transition-colors hover:decoration-accent"
							>
								{cert.name}
							</a>
						{:else}
							<span class="font-medium text-heading">{cert.name}</span>
						{/if}
						<span class="text-muted"> · {cert.issuer}</span>
					</div>
					<span class="font-mono text-xs text-muted">{cert.year}</span>
				</li>
			{/each}
		</ul>
	</div>

	<div class="mt-12 border-t border-line pt-8 text-sm text-muted">
		<span class="font-mono text-xs uppercase tracking-[0.2em]">Languages:</span>
		<span class="ml-2 text-fg">{languages.join(' · ')}</span>
	</div>
</section>
