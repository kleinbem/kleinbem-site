<script lang="ts">
  import type { Attachment } from "svelte/attachments";

  let { onToken }: { onToken: (token: string) => void } = $props();

  // Not a secret — Turnstile sitekeys are meant to ship in page source, same
  // as the Cloudflare Web Analytics token in Layout.astro. Provisioned by
  // nix/infra/cloudflare-turnstile.tf (`tofu output turnstile_site_key`).
  const SITE_KEY = "0x4AAAAAAE2-QWKGJRnCOdvp";

  function loadScript(): Promise<void> {
    const w = window as unknown as { turnstile?: unknown };
    if (w.turnstile) return Promise.resolve();
    const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile]');
    if (existing) {
      // Another widget's load is still in flight (a failed one removes its tag).
      return new Promise((resolve, reject) => {
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => reject(new Error("Failed to load Turnstile")), {
          once: true,
        });
      });
    }
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
      script.async = true;
      script.defer = true;
      script.dataset.turnstile = "true";
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        reject(new Error("Failed to load Turnstile"));
      };
      document.head.appendChild(script);
    });
  }

  const mountTurnstile: Attachment<HTMLDivElement> = (container) => {
    let widgetId: string | undefined;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled) return;
        const turnstile = (window as unknown as { turnstile: any }).turnstile;
        widgetId = turnstile.render(container, {
          sitekey: SITE_KEY,
          callback: (token: string) => onToken(token),
          "expired-callback": () => onToken(""),
          "error-callback": () => onToken(""),
        });
      })
      .catch((err) => console.error("Turnstile widget failed to load", err));
    return () => {
      cancelled = true;
      const turnstile = (window as unknown as { turnstile?: any }).turnstile;
      if (widgetId && turnstile) turnstile.remove(widgetId);
    };
  };
</script>

<div {@attach mountTurnstile}></div>
