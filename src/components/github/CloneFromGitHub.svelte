<script lang="ts">
  import { Search, Lock, Star, GitFork, Loader2, FolderOpen } from "lucide-svelte";
  import { open } from "@tauri-apps/plugin-dialog";
  import { untrack } from "svelte";
  import Modal from "../shared/Modal.svelte";
  import { settings } from "../../lib/stores/settings";
  import * as tauri from "../../lib/tauri";
  import { t } from "../../lib/i18n";
  import { roving } from "../../lib/a11y/roving";
  import type { GitHubRepo } from "../../lib/types/github";
  import type { RepoInfo } from "../../lib/types/git";
  import type { ProviderKind } from "../../lib/types/hosting";

  interface Props {
    open_: boolean;
    onclose: () => void;
    oncloned: (info: RepoInfo) => void;
  }

  let { open_: isOpen, onclose, oncloned }: Props = $props();

  let repos = $state<GitHubRepo[]>([]);
  let loading = $state(false);
  let loadingMore = $state(false);
  let cloning = $state(false);
  let error = $state("");
  let searchQuery = $state("");
  let page = $state(1);
  let hasNextPage = $state(false);
  let selectedRepo = $state<GitHubRepo | null>(null);
  let destination = $state("");

  const s = $derived($settings);

  // Hosting integrations: GitLab / Gitea repo lists when configured.
  const PROVIDER_LABEL: Record<ProviderKind, string> = { github: "GitHub", gitlab: "GitLab", gitea: "Gitea" };
  let provider = $state<ProviderKind>("github");
  let providers = $state<ProviderKind[]>(["github"]);
  let useSsh = $state(false);

  async function detectProviders() {
    const extra: ProviderKind[] = [];
    for (const p of ["gitlab", "gitea"] as const) {
      try {
        if (await tauri.hostingHasToken(p)) extra.push(p);
      } catch {
        // not configured
      }
    }
    providers = ["github", ...extra];
  }

  function listPage(n: number) {
    return provider === "github"
      ? tauri.githubListRepos(n, 30, "updated")
      : tauri.hostingListRepos(provider, n, 30);
  }

  function switchProvider(p: ProviderKind) {
    if (p === provider) return;
    provider = p;
    repos = [];
    selectedRepo = null;
    hasNextPage = false;
    loadRepos();
  }

  const filteredRepos = $derived(
    searchQuery.trim()
      ? repos.filter((r) =>
          r.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (r.description?.toLowerCase().includes(searchQuery.toLowerCase()) ?? false)
        )
      : repos,
  );

  // Only `isOpen` should trigger a load. loadRepos() reads/writes `loading`,
  // `repos` and `error`; tracking those here would re-run the effect when a
  // load finishes, looping forever on errors or an empty account.
  $effect(() => {
    if (isOpen) {
      untrack(() => {
        // Every time: repos or the account may have changed since.
        loadRepos();
        detectProviders();
      });
    }
  });

  /** Bumped by every (re)load, so a page of an earlier list is dropped. */
  let listSeq = 0;

  async function loadRepos() {
    const my = ++listSeq;
    loadingMore = false;
    loading = true;
    error = "";
    try {
      const result = await listPage(1);
      if (my !== listSeq) return;
      repos = result.repos;
      hasNextPage = result.has_next_page;
      page = 1;
    } catch (err) {
      if (my !== listSeq) return;
      repos = [];
      hasNextPage = false;
      error = String(err);
    } finally {
      if (my === listSeq) loading = false;
    }
  }

  async function loadMore() {
    if (loadingMore) return;
    const my = listSeq;
    loadingMore = true;
    try {
      const nextPage = page + 1;
      const result = await listPage(nextPage);
      if (my !== listSeq) return;
      repos = [...repos, ...result.repos];
      hasNextPage = result.has_next_page;
      page = nextPage;
    } catch (err) {
      if (my === listSeq) error = String(err);
    } finally {
      if (my === listSeq) loadingMore = false;
    }
  }

  function selectRepo(repo: GitHubRepo) {
    selectedRepo = repo;
    const baseDir = (s.default_repo_dir ?? "").replace(/[\\/]+$/, "");
    // Without a default directory, leave it empty so the user picks one:
    // a bare relative name would clone into the app's working directory.
    destination = baseDir ? `${baseDir}/${repo.name}` : "";
  }

  async function pickDestination() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: $t("github.cloneDestination"),
    });
    if (selected) {
      destination = selectedRepo
        ? `${selected}/${selectedRepo.name}`
        : (selected as string);
    }
  }

  async function handleClone() {
    if (!selectedRepo || !destination.trim() || cloning) return;
    cloning = true;
    error = "";
    try {
      const info = await tauri.githubCloneRepo(
        useSsh && selectedRepo.ssh_url ? selectedRepo.ssh_url : selectedRepo.clone_url,
        destination.trim(),
      );
      oncloned(info);
      handleClose();
    } catch (err) {
      error = String(err);
    } finally {
      cloning = false;
    }
  }

  function handleClose() {
    selectedRepo = null;
    searchQuery = "";
    error = "";
    onclose();
  }

  function formatDate(iso: string): string {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    if (days === 0) return $t("github.updatedToday");
    if (days === 1) return $t("github.updatedYesterday");
    if (days < 30) return $t("github.updatedDaysAgo", { count: days });
    if (days < 365) return $t("github.updatedMonthsAgo", { count: Math.floor(days / 30) });
    return $t("github.updatedYearsAgo", { count: Math.floor(days / 365) });
  }
</script>

<Modal open={isOpen} title={$t("github.cloneFrom", { provider: PROVIDER_LABEL[provider] })} onclose={handleClose} width="560px">
  {#if error}
    <div class="error-banner" role="alert">{error}</div>
  {/if}

  {#if selectedRepo}
    <!-- Clone form -->
    <div class="clone-form">
      <div class="selected-repo">
        <span class="repo-full-name">{selectedRepo.full_name}</span>
        <button class="btn-link" onclick={() => (selectedRepo = null)}>{$t("github.change")}</button>
      </div>

      <label class="field-label">
        {$t("github.destination")}
        <div class="dest-row">
          <input
            type="text"
            class="dest-input"
            bind:value={destination}
            placeholder={$t("github.destinationPlaceholder")}
          />
          <button class="btn-secondary" onclick={pickDestination} title={$t("app.chooseFolder")} aria-label={$t("app.chooseFolder")}>
            <FolderOpen size={14} />
          </button>
        </div>
      </label>

      <label class="ssh-toggle">
        <input type="checkbox" bind:checked={useSsh} />
        <span>{$t("github.cloneOverSsh")} <code>{selectedRepo.ssh_url}</code></span>
      </label>

      <button
        class="btn-primary"
        onclick={handleClone}
        disabled={cloning || !destination.trim()}
      >
        {#if cloning}
          <Loader2 size={14} class="spinner" />
          <span>{$t("github.cloning")}</span>
        {:else}
          <span>{$t("github.clone")}</span>
        {/if}
      </button>
    </div>
  {:else}
    <!-- Repo list -->
    {#if providers.length > 1}
      <div class="provider-tabs" role="tablist" aria-label={$t("github.provider")} use:roving={{ items: '[role="tab"]', orientation: "horizontal", current: ".active" }}>
        {#each providers as p (p)}
          <button class="provider-tab" class:active={provider === p} role="tab" aria-selected={provider === p} onclick={() => switchProvider(p)}>
            {PROVIDER_LABEL[p]}
          </button>
        {/each}
      </div>
    {/if}
    <div class="search-bar">
      <Search size={14} />
      <input
        type="text"
        class="search-input"
        placeholder={$t("github.filterRepos")}
        aria-label={$t("github.filterRepos")}
        bind:value={searchQuery}
      />
    </div>

    {#if loading}
      <div class="loading-state">
        <Loader2 size={20} class="spinner" />
        <span>{$t("github.loadingRepos")}</span>
      </div>
    {:else}
      <div class="repo-list" role="group" aria-label={$t("github.repoList")} use:roving={{ items: ".repo-item" }}>
        {#each filteredRepos as repo (repo.id)}
          <button class="repo-item" onclick={() => selectRepo(repo)}>
            <div class="repo-top">
              <span class="repo-name">{repo.full_name}</span>
              <div class="repo-badges">
                {#if repo.private}
                  <span class="badge private"><Lock size={10} /> {$t("github.private")}</span>
                {/if}
                {#if repo.fork}
                  <span class="badge fork"><GitFork size={10} /> {$t("github.fork")}</span>
                {/if}
              </div>
            </div>
            {#if repo.description}
              <span class="repo-desc">{repo.description}</span>
            {/if}
            <div class="repo-meta">
              {#if repo.stargazers_count > 0}
                <span class="meta-item"><Star size={11} /> {repo.stargazers_count}</span>
              {/if}
              <span class="meta-item">{formatDate(repo.updated_at)}</span>
            </div>
          </button>
        {/each}

        {#if filteredRepos.length === 0 && !loading}
          <div class="empty-state">{$t("github.noRepos")}</div>
        {/if}
      </div>

      {#if hasNextPage && !searchQuery}
        <button
          class="load-more-btn"
          onclick={loadMore}
          disabled={loadingMore}
        >
          {#if loadingMore}
            <Loader2 size={14} class="spinner" />
            {$t("github.loadingShort")}
          {:else}
            {$t("github.loadMore")}
          {/if}
        </button>
      {/if}
    {/if}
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

  .search-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid var(--color-border);
    border-radius: 6px;
    background: var(--color-bg);
    margin-bottom: 12px;
    color: var(--color-text-muted);
  }

  .search-bar:focus-within {
    border-color: var(--ink-accent);
    box-shadow: inset 0 0 0 1px var(--ink-accent);
  }

  .search-input {
    flex: 1;
    border: none;
    background: transparent;
    color: var(--color-text-primary);
    font-size: 13px;
    outline: none; /* focus: shown by the box around it */
  }

  .search-input::placeholder {
    color: var(--color-text-muted);
  }

  .loading-state {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 32px;
    color: var(--color-text-muted);
    font-size: 13px;
  }

  .repo-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 360px;
    overflow-y: auto;
  }

  .repo-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    color: var(--color-text-primary);
    cursor: pointer;
    text-align: left;
    transition: background 0.1s, border-color 0.1s;
    width: 100%;
  }

  .repo-item:hover {
    background: var(--color-surface-elevated);
    border-color: var(--color-border);
  }

  .repo-top {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .repo-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink-accent);
  }

  .repo-badges {
    display: flex;
    gap: 4px;
  }

  .badge {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 3px;
    background: var(--color-surface-elevated);
    color: var(--color-text-muted);
  }

  .repo-desc {
    font-size: 12px;
    color: var(--color-text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .repo-meta {
    display: flex;
    gap: 12px;
  }

  .meta-item {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 11px;
    color: var(--color-text-muted);
  }

  .empty-state {
    padding: 24px;
    text-align: center;
    color: var(--color-text-muted);
    font-size: 13px;
  }

  .load-more-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    padding: 8px;
    margin-top: 8px;
    border: 1px solid var(--color-border);
    border-radius: 6px;
    background: transparent;
    color: var(--color-text-muted);
    font-size: 12px;
    cursor: pointer;
    transition: background 0.1s;
  }

  .load-more-btn:hover {
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
  }

  .load-more-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  /* Clone form */
  .clone-form {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .selected-repo {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    border-radius: 6px;
    background: var(--color-surface-elevated);
  }

  .repo-full-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink-accent);
    font-family: var(--font-mono);
  }

  .btn-link {
    border: none;
    background: transparent;
    color: var(--color-text-muted);
    font-size: 12px;
    cursor: pointer;
    text-decoration: underline;
  }

  .btn-link:hover {
    color: var(--color-text-primary);
  }

  .field-label {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .dest-row {
    display: flex;
    gap: 6px;
  }

  .dest-input {
    flex: 1;
    padding: 8px 10px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-bg);
    color: var(--color-text-primary);
    font-size: 12px;
    font-family: var(--font-mono);
  }

  .dest-input:focus {
    border-color: var(--ink-accent);
  }

  .btn-secondary {
    display: flex;
    align-items: center;
    padding: 8px 10px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-surface-elevated);
    color: var(--color-text-primary);
    cursor: pointer;
    transition: border-color 0.1s;
  }

  .btn-secondary:hover {
    border-color: var(--ink-accent);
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

  :global(.spinner) {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }

  /* Hosting integrations */
  .provider-tabs {
    display: flex;
    gap: 2px;
    margin-bottom: 10px;
    border-bottom: 1px solid var(--color-border);
  }

  .provider-tab {
    padding: 6px 12px;
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--color-text-muted);
    font-size: 12px;
    cursor: pointer;
  }

  .provider-tab.active {
    color: var(--color-text-primary);
    border-bottom-color: var(--ink-accent);
  }

  .ssh-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--color-text-muted);
    cursor: pointer;
    min-width: 0;
  }

  .ssh-toggle span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ssh-toggle code {
    font-family: var(--font-mono);
    font-size: 11px;
  }
</style>
