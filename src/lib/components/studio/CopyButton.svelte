<script lang="ts">
  import { onDestroy } from "svelte";
  import { quietButton } from "#lib/studio/ui.js";

  let { text, label = "Copy" }: { text: string; label?: string } = $props();

  let outcome: "idle" | "copied" | "failed" = $state("idle");
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      outcome = "copied";
    } catch (err) {
      console.error("copy failed", err);
      outcome = "failed";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (outcome = "idle"), 2000);
  }

  onDestroy(() => clearTimeout(timer));
</script>

<button type="button" class={quietButton} onclick={copy}>
  <span aria-live="polite">
    {outcome === "copied" ? "Copied" : outcome === "failed" ? "Copy failed" : label}
  </span>
</button>
