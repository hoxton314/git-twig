<script lang="ts">
  import { Loader2, ExternalLink, FolderOpen } from "lucide-svelte";
  import { open as openDialog } from "@tauri-apps/plugin-dialog";
  import { open as openUrl } from "@tauri-apps/plugin-shell";
  import Modal from "../shared/Modal.svelte";
  import { settings } from "../../lib/stores/settings";
  import * as tauri from "../../lib/tauri";
  import { t } from "../../lib/i18n";
  import { markers, segments } from "./prFormat";
  import type { GitHubRepo } from "../../lib/types/github";
  import type { RepoInfo } from "../../lib/types/git";

  interface Props {
    open_: boolean;
    onclose: () => void;
    oncreated: (info: RepoInfo) => void;
  }

  let { open_: isOpen, onclose, oncreated }: Props = $props();

  let name = $state("");
  let description = $state("");
  let isPrivate = $state(true);
  let autoInit = $state(true);
  let creating = $state(false);
  let cloning = $state(false);
  let error = $state("");
  let createdRepo = $state<GitHubRepo | null>(null);

  const s = $derived($settings);

  async function handleCreate() {
    if (!name.trim() || creating) return;
    creating = true;
    error = "";
    try {
      createdRepo = await tauri.githubCreateRepo(
        name.trim(),
        description.trim() || null,
        isPrivate,
        autoInit,
      );
    } catch (err) {
      error = String(err);
    } finally {
      creating = false;
    }
  }

  async function handleCloneLocally() {
    if (!createdRepo || cloning) return;
    cloning = true;
    error = "";
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: $t("github.cloneDestination"),
        defaultPath: s.default_repo_dir ?? undefined,
      });
      if (!selected) {
        cloning = false;
        return;
      }
      const dest = `${selected}/${createdRepo.name}`;

      const info = await tauri.githubCloneRepo(createdRepo.clone_url, dest);
      oncreated(info);
      handleClose();
    } catch (err) {
      error = String(err);
    } finally {
      cloning = false;
    }
  }

  function handleOpenInBrowser() {
    if (createdRepo) {
      openUrl(createdRepo.html_url);
    }
  }

  function handleClose() {
    name = "";
    description = "";
    isPrivate = true;
    autoInit = true;
    error = "";
    createdRepo = null;
    onclose();
  }
</script>

<Modal open={isOpen} title={$t("github.newRepoTitle")} onclose={handleClose} width="460px">
  {#if error}
    <div class="error-banner" role="alert">{error}</div>
  {/if}

  {#if createdRepo}
    <!-- Success state -->
    <div class="success-state">
      <div class="success-msg" role="status">
        {#each segments($t("github.repoCreated", markers("name"))) as seg}{#if seg.param === "name"}<strong>{createdRepo.full_name}</strong>{:else}{seg.text}{/if}{/each}
      </div>

      <div class="success-actions">
        <button class="btn-primary" onclick={handleCloneLocally} disabled={cloning}>
          {#if cloning}
            <Loader2 size={14} class="spinner" />
            <span>{$t("github.cloning")}</span>
          {:else}
            <FolderOpen size={14} />
            <span>{$t("github.cloneLocally")}</span>
          {/if}
        </button>
        <button class="btn-secondary" onclick={handleOpenInBrowser}>
          <ExternalLink size={14} />
          <span>{$t("github.openOnGitHub")}</span>
        </button>
        <button class="btn-ghost" onclick={handleClose}>{$t("common.close")}</button>
      </div>
    </div>
  {:else}
    <!-- Create form -->
    <div class="create-form">
      <label class="field-label">
        {$t("github.repoName")}
        <input
          type="text"
          class="field-input"
          placeholder={$t("github.repoNamePlaceholder")}
          bind:value={name}
          onkeydown={(e) => e.key === "Enter" && handleCreate()}
        />
      </label>

      <label class="field-label">
        {$t("github.description")}
        <input
          type="text"
          class="field-input"
          placeholder={$t("github.optionalDescription")}
          bind:value={description}
        />
      </label>

      <div class="visibility-row">
        <span class="field-label-text">{$t("github.visibility")}</span>
        <div class="visibility-toggle" role="group" aria-label={$t("github.visibility")}>
          <button
            class="vis-btn"
            class:active={isPrivate}
            aria-pressed={isPrivate}
            onclick={() => (isPrivate = true)}
          >
            {$t("github.private")}
          </button>
          <button
            class="vis-btn"
            class:active={!isPrivate}
            aria-pressed={!isPrivate}
            onclick={() => (isPrivate = false)}
          >
            {$t("github.public")}
          </button>
        </div>
      </div>

      <label class="checkbox-row">
        <input type="checkbox" bind:checked={autoInit} />
        <span>{$t("github.initReadme")}</span>
      </label>

      <button
        class="btn-primary"
        onclick={handleCreate}
        disabled={creating || !name.trim()}
      >
        {#if creating}
          <Loader2 size={14} class="spinner" />
          <span>{$t("github.creating")}</span>
        {:else}
          <span>{$t("github.createRepo")}</span>
        {/if}
      </button>
    </div>
  {/if}
</Modal>

<style>
  .error-banner {
    padding: 8px 12px;
    margin-bottom: 12px;
    border-radius: 4px;
    background: var(--color-diff-del-bg);
    color: var(--color-diff-del-text);
    font-size: 12px;
    word-break: break-word;
  }

  .create-form {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .field-label {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .field-label-text {
    font-size: 12px;
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .field-input {
    padding: 8px 10px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-bg);
    color: var(--color-text-primary);
    font-size: 13px;
  }

  .field-input:focus {
    border-color: var(--ink-accent);
  }

  .field-input::placeholder {
    color: var(--color-text-muted);
  }

  .visibility-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .visibility-toggle {
    display: flex;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    overflow: hidden;
  }

  .vis-btn {
    padding: 6px 14px;
    border: none;
    background: transparent;
    color: var(--color-text-muted);
    font-size: 12px;
    cursor: pointer;
    transition: background 0.1s, color 0.1s;
  }

  .vis-btn:first-child {
    border-right: 1px solid var(--color-border);
  }

  .vis-btn.active {
    background: var(--color-accent);
    color: var(--color-on-accent);
  }

  .checkbox-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .checkbox-row input[type="checkbox"] {
    accent-color: var(--color-accent);
  }

  .btn-primary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 10px;
    border: none;
    border-radius: 6px;
    background: var(--color-accent);
    color: var(--color-on-accent);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: opacity 0.15s;
  }

  .btn-primary:hover {
    filter: brightness(1.08);
  }

  .btn-primary:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* Success state */
  .success-state {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .success-msg {
    font-size: 13px;
    color: var(--color-text-primary);
    padding: 12px;
    border-radius: 6px;
    background: rgba(158, 206, 106, 0.1);
    border: 1px solid rgba(158, 206, 106, 0.2);
  }

  .success-msg strong {
    font-family: var(--font-mono);
    color: var(--ink-accent);
  }

  .success-actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .btn-secondary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 10px;
    border: 1px solid var(--color-border);
    border-radius: 6px;
    background: transparent;
    color: var(--color-text-primary);
    font-size: 13px;
    cursor: pointer;
    transition: border-color 0.1s;
  }

  .btn-secondary:hover {
    border-color: var(--ink-accent);
  }

  .btn-ghost {
    padding: 8px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--color-text-muted);
    font-size: 12px;
    cursor: pointer;
    text-align: center;
  }

  .btn-ghost:hover {
    color: var(--color-text-primary);
  }

  :global(.spinner) {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
</style>
