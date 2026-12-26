# Architecture

`kleinbem-site` is Martin Kleinberger's personal website, blog, and public brand SSOT, built with Svelte 5, SvelteKit 3, Tailwind CSS v4, and `@kleinbem/web-config`, deployed on Cloudflare Workers.

## Module Boundaries

| Layer | Path | Responsibility |
|---|---|---|
| Canonical brand data | `src/lib/data/site.ts`, `src/lib/data/experience.ts`, `src/lib/data/services.ts`, `src/lib/data/courses.ts`, `src/lib/data/links.ts` | Single source of truth for bio, roles, consulting services, courses, and public profile links consumed by pages, JSON API routes, CV builder, and profile sync scripts. |
| Blog content & loader | `src/lib/blog/index.ts`, `src/lib/blog/posts/` | Markdown blog posts parsed via `gray-matter` and `marked`, exposed to `/blog`, `/blog/[slug]`, `/blog/[slug].md`, `/api/blog`, and `/rss.xml`. |
| Auth & Workers hooks | `src/hooks.server.ts`, `src/lib/server/auth.ts`, `src/routes/auth/` | Pocket ID OIDC login/callback/logout/session flow reading Cloudflare Workers bindings via `import { env } from 'cloudflare:workers'`. |
| UI components & pages | `src/lib/components/`, `src/routes/` | Svelte 5 runes UI (`AuthNav.svelte`, `ContactForm.svelte`, `LinksHub.svelte`, `Seo.svelte`, `TurnstileWidget.svelte`), public pages, and JSON/MCP API endpoints (`src/routes/api/`). |
| Brand sync & CV scripts | `scripts/build_cv.py`, `scripts/sync_profiles.py`, `scripts/test_brand_scripts.py` | Hermetic Python tooling that generates CVs and syncs external profiles (GitHub, Hugging Face, DEV.to) from `src/lib/data/`. |

## Key Invariants

- **SvelteKit 3 + `#lib` imports**: Config lives in `vite.config.ts` via `@kleinbem/web-config` (no `svelte.config.js`). Import internal modules via `#lib/...` with explicit `.js` extensions, never `$lib`.
- **Workers `env` contract**: Server routes read secrets and bindings via `import { env } from 'cloudflare:workers'` typed in `src/app.d.ts` (`event.platform` does not exist in SvelteKit 3).
- **Single source of truth**: Update bio, roles, links, and services in `src/lib/data/` first; regenerate CVs and profile mirrors with `npm run build:cv` and `npm run sync:profiles`.
- **Pinned Svelte MCP version**: Keep `@sveltejs/mcp` pinned identically across `AGENTS.md`, `.mcp.json`, `.agents/skills/svelte-code-writer/SKILL.md`, and `.claude/agents/svelte-file-editor.md`.
