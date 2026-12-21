import { bindings, defineConfig } from 'cf/config';

// The adapter generates the Worker entrypoint and assets, so neither is set
// here. www.kleinbem.dev is attached in nix/infra, which keeps zone rights
// out of the CI deploy token.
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
			TURNSTILE_SECRET_KEY: bindings.secret()
		}
	}
});
