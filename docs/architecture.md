# Architecture

`kleinbem-site` is Martin Kleinberger's personal website, blog, and public brand SSOT, built with Svelte 5, SvelteKit 3, Tailwind CSS v4, and `@kleinbem/web-config`, deployed on Cloudflare Workers.

## Module Boundaries

| Layer | Path | Responsibility |
|---|---|---|
| Canonical brand data | `src/lib/data/site.ts`, `src/lib/data/experience.ts`, `src/lib/data/services.ts`, `src/lib/data/courses.ts`, `src/lib/data/links.ts`, `src/lib/data/brand.ts` | Single source of truth for bio, roles, consulting services, courses, public profile links, and the per-platform profile copy (`brand.ts`) consumed by pages, JSON/MCP API routes, CV builder, and profile sync scripts. |
| Blog content & parser | `src/lib/blog/parse.ts`, `src/lib/blog/index.ts`, `src/lib/blog/posts/` | Pure frontmatter/Markdown parser (`parseBlogPost`, `sortPublishedPosts`) plus Vite glob loader exposing `/blog`, `/blog/[slug]`, `/blog/[slug].md`, `/api/blog`, and `/rss.xml`. |
| Server core & auth | `src/hooks.server.ts`, `src/lib/server/auth.ts`, `src/lib/server/contact.ts`, `src/lib/server/mcp.ts`, `src/routes/auth/`, `src/routes/api/` | Security-header hook, Authentik OIDC/PKCE helpers (`safeRedirectPath`, `pkceChallenge`), contact payload validation/sanitization (`parseContactBody`, `validateContactFields`), and stateless MCP JSON-RPC dispatcher (`handleMcpRequest`). Pure helpers stay free of `cloudflare:workers` imports so `test/` runs directly under `node --test`. |
| UI components & pages | `src/lib/components/`, `src/routes/` | Svelte 5 runes UI (`AuthNav.svelte`, `ContactForm.svelte`, `LinksHub.svelte`, `Seo.svelte`, `TurnstileWidget.svelte`) styled with `@kleinbem/web-config` semantic tokens (`text-accent-soft-fg` for accent text on dark/light surfaces, `text-status-danger` for errors). |
| Brand sync & CV scripts | `scripts/build_cv.py`, `scripts/build_cv_lib/`, `scripts/sync_profiles.py`, `scripts/sync_profiles_lib/`, `scripts/test_brand_scripts.py` | Python tooling generating CVs and syncing external profiles (GitHub, Hugging Face, DEV.to) from `src/lib/data/` and `src/lib/blog/posts/`. Every check is a typed `Finding`; `--json-report` writes them per platform. |
| Tests | `test/auth.test.ts`, `test/blog.test.ts`, `test/brand.test.ts`, `test/contact.test.ts`, `test/mcp.test.ts`, `scripts/test_brand_scripts.py` | Hermetic Node (`npm test`) and Python (`npm run test:scripts`) suites run on every CI build alongside `npm run check` and `npm run build`. |

## Key Invariants

- **SvelteKit 3 + `#lib` imports**: Config lives in `vite.config.ts` via `@kleinbem/web-config` (no `svelte.config.js`). Import internal modules via `#lib/...` with explicit `.js` extensions, never `$lib`.
- **Workers `env` contract**: Server routes read secrets and bindings via `import { env } from 'cloudflare:workers'` typed in `src/app.d.ts` (`event.platform` does not exist in SvelteKit 3). Pure server helpers in `src/lib/server/` stay decoupled from `cloudflare:workers`.
- **Single source of truth**: Update bio, roles, links, services, and profile copy in `src/lib/data/` first; regenerate CVs and profile mirrors with `npm run build:cv` and `npm run sync:profiles`.
- **WCAG AA semantic tokens**: Use `bg-accent text-accent-fg` for solid primary buttons, `text-accent-soft-fg` for accent text/links on surfaces, and `text-status-danger` for validation/error messages.
- **Pinned Svelte MCP version**: Keep `@sveltejs/mcp` pinned identically across `AGENTS.md`, `.mcp.json`, `.agents/skills/svelte-code-writer/SKILL.md`, and `.claude/agents/svelte-file-editor.md`.
