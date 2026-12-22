<script lang="ts">
  import { open as openUrl } from "@tauri-apps/plugin-shell";
  import { renderMarkdown } from "../../lib/markdown";

  let { source }: { source: string } = $props();

  const html = $derived(renderMarkdown(source));

  // Links open in the system browser, never in the webview.
  function handleClick(e: MouseEvent) {
    const a = (e.target as HTMLElement | null)?.closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href");
    if (href && /^(https?:|mailto:)/i.test(href)) openUrl(href);
  }
</script>

<!-- Safe: renderMarkdown escapes all input and emits only whitelisted markup. -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="markdown" onclick={handleClick}>{@html html}</div>

<style>
  .markdown {
    font-size: 13px;
    line-height: 1.55;
    color: var(--color-text-primary);
    word-wrap: break-word;
  }

  .markdown :global(h1),
  .markdown :global(h2),
  .markdown :global(h3),
  .markdown :global(h4),
  .markdown :global(h5),
  .markdown :global(h6) {
    margin: 14px 0 6px;
    font-weight: 600;
    line-height: 1.3;
  }

  .markdown :global(h1) { font-size: 17px; }
  .markdown :global(h2) { font-size: 15px; }
  .markdown :global(h3) { font-size: 14px; }
  .markdown :global(h4),
  .markdown :global(h5),
  .markdown :global(h6) { font-size: 13px; }

  .markdown :global(p) {
    margin: 0 0 10px;
  }

  .markdown :global(ul),
  .markdown :global(ol) {
    margin: 0 0 10px;
    padding-left: 22px;
  }

  .markdown :global(ul) {
    list-style: disc;
  }

  .markdown :global(ol) {
    list-style: decimal;
  }

  .markdown :global(li.md-task) {
    list-style: none;
    margin-left: -18px;
  }

  .markdown :global(.md-check) {
    color: var(--color-text-muted);
  }

  .markdown :global(.md-check.done) {
    color: var(--color-diff-add-text);
  }

  .markdown :global(code) {
    font-family: var(--font-mono);
    font-size: 12px;
    padding: 1px 4px;
    border-radius: 3px;
    background: var(--color-surface-elevated);
  }

  .markdown :global(pre) {
    margin: 0 0 10px;
    padding: 10px 12px;
    border-radius: 6px;
    background: var(--color-bg);
    border: 1px solid var(--color-border);
    overflow-x: auto;
  }

  .markdown :global(pre code) {
    padding: 0;
    background: none;
  }

  .markdown :global(blockquote) {
    margin: 0 0 10px;
    padding: 0 12px;
    border-left: 3px solid var(--color-border);
    color: var(--color-text-muted);
  }

  .markdown :global(hr) {
    border: none;
    border-top: 1px solid var(--color-border);
    margin: 12px 0;
  }

  .markdown :global(table) {
    border-collapse: collapse;
    margin: 0 0 10px;
    font-size: 12px;
  }

  .markdown :global(th),
  .markdown :global(td) {
    border: 1px solid var(--color-border);
    padding: 4px 8px;
  }

  .markdown :global(a.md-link) {
    color: var(--color-accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .markdown > :global(:last-child) {
    margin-bottom: 0;
  }
</style>
