<script lang="ts">
  import { tick } from "svelte";
  import { X } from "lucide-svelte";
  import { toasts, dismissToast, holdToasts, releaseToasts, type Toast } from "../../lib/stores/toasts";
  import { t } from "../../lib/i18n";

  async function runAction(item: Toast) {
    dismiss(item);
    await item.action?.run();
  }

  /** Where the focus came from (F6), to go back to after the last toast. */
  let origin: HTMLElement | null = null;
  let stack = $state<HTMLElement | null>(null);

  function onfocusin(e: FocusEvent) {
    holdToasts();
    const from = e.relatedTarget as HTMLElement | null;
    if (from && !stack?.contains(from)) origin = from;
  }

  function dismiss(item: Toast) {
    dismissToast(item.id);
    void tick().then(() => {
      if (document.activeElement !== document.body) return;
      const next = stack?.querySelector<HTMLElement>("button") ?? origin;
      if (next?.isConnected) next.focus();
    });
  }

  /**
   * What screen readers announce. Two live regions that are always there (one
   * created together with its text is often not read), fed only with new
   * toasts: closing one must not read an older one again.
   */
  let polite = $state({ id: 0, text: "" });
  let urgent = $state({ id: 0, text: "" });
  let seen = 0;

  $effect(() => {
    const fresh = $toasts.filter((item) => item.id > seen);
    if (fresh.length === 0) return;
    seen = fresh[fresh.length - 1].id;
    const textOf = (items: Toast[]) => items.map((i) => [i.title, i.message].filter(Boolean).join(": ")).join("\n");
    const errors = fresh.filter((i) => i.kind === "error");
    const others = fresh.filter((i) => i.kind !== "error");
    if (errors.length > 0) urgent = { id: seen, text: textOf(errors) };
    if (others.length > 0) polite = { id: seen, text: textOf(others) };
  });

  // The hovered or focused toast may be the one that disappears: no leave event then.
  $effect(() => {
    if ($toasts.length === 0) releaseToasts();
  });
</script>

<div class="sr-only" role="status">{#key polite.id}<span>{polite.text}</span>{/key}</div>
<div class="sr-only" role="alert">{#key urgent.id}<span>{urgent.text}</span>{/key}</div>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="toaster" onmouseenter={holdToasts} onmouseleave={releaseToasts} {onfocusin} onfocusout={releaseToasts}>
  <div class="stack" bind:this={stack} role="region" aria-label={$t("a11y.notifications")} data-panel>
    {#each $toasts as item (item.id)}
      <div class="toast {item.kind}">
        <div class="body">
          {#if item.title}<div class="title">{item.title}</div>{/if}
          <div class="message">{item.message}</div>
        </div>
        {#if item.action}
          <button class="action" onclick={() => runAction(item)}>{item.action.label}</button>
        {/if}
        <button class="close" aria-label={$t("shared.dismissNotification")} onclick={() => dismiss(item)}>
          <X size={12} />
        </button>
      </div>
    {/each}
  </div>
</div>

<style>
  .toaster {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 1100;
    max-width: min(420px, calc(100vw - 32px));
    pointer-events: none;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .toast {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--color-border);
    border-left: 3px solid var(--ink-accent);
    border-radius: 6px;
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    font-size: 12px;
    pointer-events: auto;
  }

  .toast.success {
    border-left-color: var(--color-diff-add-text);
  }
  .toast.error {
    border-left-color: var(--color-diff-del-text);
  }
  .toast.warning {
    border-left-color: var(--color-lane-2);
  }

  .body {
    flex: 1;
    min-width: 0;
  }

  .title {
    font-weight: 600;
    margin-bottom: 2px;
  }

  .message {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 160px;
    overflow-y: auto;
  }

  .action {
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: transparent;
    color: var(--ink-accent);
    font-size: 12px;
    padding: 2px 8px;
    cursor: pointer;
  }

  .close {
    border: none;
    background: transparent;
    color: var(--color-text-muted);
    cursor: pointer;
    padding: 2px;
  }

  .close:hover {
    color: var(--color-text-primary);
  }
</style>
