<script lang="ts">
  import Modal from "../shared/Modal.svelte";
  import { Loader2, Play } from "lucide-svelte";
  import {
    continueDialog,
    continueOperation,
    operationState,
    operationBusy,
    operationLabel,
    dialogVisible,
  } from "../../lib/stores/operation";
  import { activeRepoPath } from "../../lib/stores/repos";
  import { t } from "../../lib/i18n";

  const st = $derived($operationState);
  const dialog = $derived($continueDialog);
  let message = $state("");

  // Load the prepared message each time the dialog opens.
  $effect(() => {
    if (dialog) message = dialog.message;
  });

  const kind = $derived(st?.kind ?? "none");
  const title = $derived(
    kind === "merge" ? $t("conflicts.commitMergeTitle") : $t("operation.continue", { name: operationLabel(kind) }),
  );

  function close() {
    continueDialog.set(null);
  }

  async function submit() {
    if (!dialog || !message.trim() || $operationBusy) return;
    const { path } = dialog;
    // A merge that fails (a hook said no) stays open, or the edited message
    // would be lost; git keeps it itself for the other operations.
    const keepOnFailure = kind === "merge";
    if (!keepOnFailure) close();
    const ok = await continueOperation(path, message);
    if (ok && keepOnFailure) close();
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  }
</script>

<Modal open={dialogVisible(dialog, $activeRepoPath)} {title} onclose={close} width="560px">
  <div class="body">
    <p class="hint">
      {#if kind === "rebase"}
        {st?.current_subject
          ? $t("conflicts.rebasedMessageNamed", { subject: st.current_subject })
          : $t("conflicts.rebasedMessage")}
      {:else if kind === "merge"}
        {$t("conflicts.reviewMergeMessage")}
      {:else}
        {$t("conflicts.messageFor", { name: operationLabel(kind).toLowerCase() })}
      {/if}
    </p>
    <textarea
      class="msg"
      bind:value={message}
      rows="8"
      spellcheck="true"
      aria-label={$t("conflicts.commitMessage")}
      onkeydown={onKeydown}
    ></textarea>
    <div class="footer">
      <span class="shortcut">{$t("conflicts.ctrlEnter")}</span>
      <button class="btn" onclick={close}>{$t("common.cancel")}</button>
      <button class="btn primary" onclick={submit} disabled={!message.trim() || !!$operationBusy}>
        {#if $operationBusy}<Loader2 size={13} class="spinner" />{:else}<Play size={13} />{/if}
        {kind === "merge" ? $t("conflicts.commitMerge") : $t("conflicts.continue")}
      </button>
    </div>
  </div>
</Modal>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: 12px;
  }

  .msg {
    width: 100%;
    box-sizing: border-box;
    padding: 8px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-bg);
    color: var(--color-text-primary);
    font-family: var(--font-mono);
    font-size: 12px;
    resize: vertical;
  }

  .msg:focus {
    border-color: var(--ink-accent);
  }

  .footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }

  .shortcut {
    margin-right: auto;
    color: var(--color-text-muted);
    font-size: 11px;
  }

  .btn {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 14px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-surface);
    color: var(--color-text-primary);
    font-size: 12px;
    cursor: pointer;
  }

  .btn:hover:not(:disabled) {
    background: var(--color-surface-elevated);
  }

  .btn.primary {
    background: var(--color-accent);
    border-color: var(--ink-accent);
    color: var(--color-on-accent);
    font-weight: 500;
  }

  .btn.primary:hover:not(:disabled) {
    background: var(--color-accent);
    filter: brightness(1.08);
  }

  .btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .body :global(.spinner) {
    animation: cd-spin 1s linear infinite;
  }

  @keyframes cd-spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
</style>
