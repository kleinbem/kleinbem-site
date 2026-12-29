import { bindings, defineConfig } from 'cf/config';

// The adapter generates the Worker entrypoint and assets, so neither is set
// here. www.kleinbem.dev is attached in nix/infra, which keeps zone rights
// out of the CI deploy token.
// The adapter reads this file at build time. Both values come from nix/infra
// and are missing in a local build or before its apply; a binding declared
// without them would fail the deploy.
const studioDatabaseId = process.env.STUDIO_D1_DATABASE_ID;
const studioAgentTokenSet = process.env.STUDIO_AGENT_TOKEN_SET === 'true';

export default defineConfig({
	worker: {
		name: 'kleinbem-site',
		// From 2026-08-04 on, the runtime has the AsyncLocalStorage SvelteKit needs.
		compatibilityDate: '2026-12-01',
		// Only www.kleinbem.dev: login and the apex redirect assume that host.
		workersDev: false,
		previewUrls: false,
		env: {
			// Not secret: it's in the authorize redirect URL anyway.
			AUTHENTIK_CLIENT_ID: bindings.text('kleinbem-site'),
			// CI uploads these with each version (ci.yaml, --secrets-file).
			AUTHENTIK_CLIENT_SECRET: bindings.secret(),
			AUTH_SESSION_SECRET: bindings.secret(),
			TURNSTILE_SECRET_KEY: bindings.secret(),
			...(studioDatabaseId
				? { STUDIO_DB: bindings.d1({ id: studioDatabaseId, name: 'kleinbem-site-studio' }) }
				: {}),
			...(studioAgentTokenSet ? { STUDIO_AGENT_TOKEN: bindings.secret() } : {})
		}
	}
});
