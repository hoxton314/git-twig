<script lang="ts">
  import { onMount } from "svelte";
  import { rememberText, unsentText } from "../../lib/stores/prReview";
  import { t } from "../../lib/i18n";

  interface Props {
    /** Under this key the text survives the box being unmounted. */
    memo: string;
    initial?: string;
    placeholder: string;
    submitLabel: string;
    /** Resolves to true once the text went out; the box is emptied then. */
    onsubmit: (text: string) => Promise<boolean> | boolean;
    secondaryLabel?: string;
    onsecondary?: (text: string) => Promise<boolean> | boolean;
    oncancel?: () => void;
    focus?: boolean;
  }

  let { memo, initial = "", placeholder, submitLabel, onsubmit, secondaryLabel, onsecondary, oncancel, focus = false }: Props = $props();

  // svelte-ignore state_referenced_locally
  let text = $state(unsentText(memo) || initial);
  let busy = $state(false);
  let field = $state<HTMLTextAreaElement | null>(null);

  onMount(() => {
    if (!focus) return;
    field?.focus();
    // Focusing shows the text field; the buttons below it belong to it.
    field?.closest(".comment-box")?.scrollIntoView({ block: "nearest" });
  });

  async function send(how: (text: string) => Promise<boolean> | boolean) {
    if (busy || !text.trim()) return;
    busy = true;
    const key = memo;
    try {
      if (!(await how(text.trim()))) return;
      rememberText(key, "");
      if (key === memo) text = "";
    } finally {
      busy = false;
    }
  }

  function cancel() {
    rememberText(memo, "");
    oncancel?.();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      send(onsubmit);
    } else if (e.key === "Escape" && (text || oncancel)) {
      // Leaves the box, not the whole panel.
      e.stopPropagation();
      if (!text) cancel();
      else field?.blur();
    }
  }
</script>

<div class="comment-box">
  <textarea
    bind:this={field}
    bind:value={text}
    oninput={() => rememberText(memo, text)}
    onkeydown={handleKeydown}
    {placeholder}
    aria-label={placeholder}
    disabled={busy}
    rows="3"
  ></textarea>
  <div class="buttons">
    {#if oncancel}<button class="btn" onclick={cancel} disabled={busy}>{$t("common.cancel")}</button>{/if}
    {#if onsecondary}<button class="btn" onclick={() => send(onsecondary)} disabled={busy || !text.trim()}>{secondaryLabel}</button>{/if}
    <button class="btn primary" onclick={() => send(onsubmit)} disabled={busy || !text.trim()}>{submitLabel}</button>
  </div>
</div>

<style>
  .comment-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-bg);
    color: var(--color-text-primary);
    font: inherit;
    font-size: 12px;
    line-height: 1.5;
    resize: vertical;
  }

  textarea:focus {
    border-color: var(--ink-accent);
  }

  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .btn {
    padding: 4px 10px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
    font-size: 12px;
    cursor: pointer;
  }

  .btn:hover:not(:disabled) {
    border-color: var(--ink-accent);
  }

  .btn.primary {
    border-color: var(--ink-accent);
    background: var(--color-accent);
    color: var(--color-on-accent);
  }

  .btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
