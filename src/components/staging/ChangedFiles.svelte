<script lang="ts">
  import { openRepoInEditor } from "../../lib/appActions";
  import { showFileHistory, showBlame } from "../../lib/stores/fileviews";
  import { openConflictResolver } from "../../lib/stores/operation";
  import {
    Plus,
    Minus,
    ChevronDown,
    ChevronRight,
    Trash2,
    ListTree,
    List,
    Search,
    X,
  } from "lucide-svelte";
  import { ask } from "@tauri-apps/plugin-dialog";
  import { onMount } from "svelte";
  import FileList, { type MenuTarget, type RowAction } from "./FileList.svelte";
  import ContextMenu, { type MenuItem } from "../shared/ContextMenu.svelte";
  import { activeRepoPath } from "../../lib/stores/repos";
  import {
    workingStatus,
    selectedWorkingFile,
    workingFileDiff,
    selectedCommitOid,
    refreshStatus,
  } from "../../lib/stores/graph";
  import { settings, updateSettings } from "../../lib/stores/settings";
  import { onAction } from "../../lib/keybindings";
  import { toast, toastError } from "../../lib/stores/toasts";
  import * as tauri from "../../lib/tauri";
  import type { FileStatus, IgnoreKind } from "../../lib/types/git";
  import { runWrite, confirmDestructive } from "./writeQueue";
  import { filterFiles, parentDir, extension } from "./fileTree";
  import { t, tr } from "../../lib/i18n";

  type Area = "staged" | "unstaged";

  const repoPath = $derived($activeRepoPath);
  const status = $derived($workingStatus);
  const selectedFile = $derived($selectedWorkingFile);
  const treeView = $derived($settings.staging_tree_view);

  let unstagedExpanded = $state(true);
  let stagedExpanded = $state(true);
  let filter = $state("");
  let filterInput = $state<HTMLInputElement | null>(null);

  const filtering = $derived(filter.trim().length > 0);
  const unstaged = $derived(filterFiles(status.unstaged, filter));
  const staged = $derived(filterFiles(status.staged, filter));

  let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null);

  let selectRequest = 0;
  async function selectFile(file: FileStatus, area: Area) {
    if (!repoPath) return;
    const path = repoPath;
    const req = ++selectRequest;
    // Clear commit selection so the diff viewer shows the working file diff.
    $selectedCommitOid = null;
    $selectedWorkingFile = { path: file.path, area };
    const current = () =>
      req === selectRequest &&
      repoPath === path &&
      $selectedWorkingFile?.path === file.path &&
      $selectedWorkingFile.area === area;
    try {
      const diff =
        area === "staged"
          ? await tauri.getStagedDiff(path, file.path)
          : await tauri.getUnstagedDiff(path, file.path);
      // Drop the result if something else was selected meanwhile.
      if (!current()) return;
      $workingFileDiff = diff;
    } catch (err) {
      if (!current()) return;
      console.error("Failed to load file diff:", err);
      $workingFileDiff = [];
    }
  }

  async function stage(files: FileStatus[]) {
    if (!repoPath || files.length === 0) return;
    const path = repoPath;
    const conflicted = files.filter((f) => f.status === "conflicted");
    if (conflicted.length > 0 && files.length > 1) {
      const ok = await ask(
        tr("staging.conflictedConfirm", { count: conflicted.length }),
        { title: tr("staging.conflictedTitle"), kind: "warning" },
      );
      if (!ok) return;
    }
    const paths = files.map((f) => f.path);
    await runWrite(path, () => tauri.stageFiles(path, paths), tr("staging.stageFailed"));
  }

  async function unstage(files: FileStatus[]) {
    if (!repoPath || files.length === 0) return;
    const path = repoPath;
    const paths = files.map((f) => f.path);
    await runWrite(path, () => tauri.unstageFiles(path, paths), tr("staging.unstageFailed"));
  }

  async function discard(files: FileStatus[]) {
    if (!repoPath || files.length === 0) return;
    const path = repoPath;
    const untracked = files.filter((f) => f.is_new).map((f) => f.path);
    const tracked = files.filter((f) => !f.is_new).map((f) => f.path);
    let text: string;
    if (files.length === 1) {
      const f = files[0];
      text = f.is_new
        ? tr("staging.deleteUntrackedConfirm", { path: f.path })
        : tr("staging.discardFileConfirm", { path: f.path });
    } else {
      text =
        untracked.length > 0
          ? tr("staging.discardFilesUntrackedConfirm", {
              count: tracked.length,
              untracked: tr("staging.untrackedFiles", { count: untracked.length }),
            })
          : tr("staging.discardFilesConfirm", { count: tracked.length });
    }
    if (!(await confirmDestructive(text, tr("staging.discardTitle")))) return;
    await runWrite(path, () => tauri.discardFiles(path, tracked, untracked), tr("staging.discardFailed"));
  }

  const unstagedActions: RowAction[] = $derived([
    {
      icon: Trash2,
      title: $t("staging.discardChanges"),
      folderTitle: $t("staging.discardChangesInFolder"),
      tone: "danger",
      run: discard,
    },
    { icon: Plus, title: $t("staging.stageFile"), folderTitle: $t("staging.stageFolder"), tone: "stage", run: stage },
  ]);
  const stagedActions: RowAction[] = $derived([
    {
      icon: Minus,
      title: $t("staging.unstageFile"),
      folderTitle: $t("staging.unstageFolder"),
      tone: "danger",
      run: unstage,
    },
  ]);

  // ── Context menu ─────────────────────────────────────────────────────

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback for webviews without async clipboard permission.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (!ok) {
        toast("error", tr("staging.clipboardError"), { title: tr("staging.copyFailed") });
        return;
      }
    }
    toast("success", tr("staging.copied", { text }), { duration: 2000 });
  }

  function absolutePath(rel: string): string {
    const root = repoPath ?? "";
    const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
    const clean = rel.replace(/\/+$/, "");
    const joined = clean ? `${root.replace(/[\\/]+$/, "")}${sep}${clean}` : root;
    return sep === "\\" ? joined.replace(/\//g, "\\") : joined;
  }

  async function openFile(rel: string) {
    if (!repoPath) return;
    try {
      await tauri.openRepoFile(repoPath, rel);
    } catch (err) {
      toastError(tr("staging.openFailed"), err);
    }
  }

  async function revealFile(rel: string) {
    if (!repoPath) return;
    try {
      await tauri.revealRepoFile(repoPath, rel);
    } catch (err) {
      toastError(tr("staging.revealFailed"), err);
    }
  }

  async function externalDiff(file: FileStatus, area: Area) {
    if (!repoPath) return;
    try {
      await tauri.openExternalDiff(repoPath, file.path, area === "staged", $settings.external_diff_tool);
    } catch (err) {
      toastError(tr("staging.externalDiffFailed"), err);
    }
  }

  async function ignore(rel: string, kind: IgnoreKind) {
    if (!repoPath) return;
    const path = repoPath;
    try {
      const result = await tauri.addToGitignore(path, rel, kind);
      if (result.already_present) {
        toast("info", tr("staging.ignoreAlreadyPresent", { pattern: result.pattern }));
      } else if (result.tracked) {
        toast(
          "warning",
          tr("staging.ignoreTracked", { pattern: result.pattern }),
          { title: tr("staging.alreadyTracked"), duration: 8000 },
        );
      } else {
        toast("success", tr("staging.ignoreAdded", { pattern: result.pattern }));
      }
    } catch (err) {
      toastError(tr("staging.ignoreFailed"), err);
    }
    await refreshStatus(path);
  }

  function ignoreItems(rel: string, isFolder: boolean): MenuItem[] {
    const items: MenuItem[] = [];
    if (isFolder) {
      items.push({ label: tr("staging.ignoreFolder", { path: rel }), action: () => ignore(rel, "folder") });
      return items;
    }
    const name = rel.replace(/\/+$/, "").split("/").pop() ?? rel;
    items.push({ label: tr("staging.ignoreName", { name }), action: () => ignore(rel, "path") });
    const ext = rel.endsWith("/") ? null : extension(rel);
    if (ext) items.push({ label: tr("staging.ignoreExtension", { ext }), action: () => ignore(rel, "extension") });
    const dir = parentDir(rel);
    if (dir) items.push({ label: tr("staging.ignoreFolder", { path: dir }), action: () => ignore(dir, "folder") });
    return items;
  }

  function fileMenu(file: FileStatus, area: Area): MenuItem[] {
    const deleted = file.status === "deleted";
    // Untracked files have nothing to compare against.
    const canDiff = !(area === "unstaged" && file.status === "untracked");
    const items: MenuItem[] = [];
    if (area === "unstaged") {
      items.push({ label: tr("staging.menuStage"), action: () => stage([file]) });
      items.push({
        label: file.is_new ? tr("staging.menuDeleteUntracked") : tr("staging.menuDiscard"),
        danger: true,
        action: () => discard([file]),
      });
    } else {
      items.push({ label: tr("staging.menuUnstage"), action: () => unstage([file]) });
    }
    if (file.status === "conflicted") {
      items.push({ label: tr("staging.menuResolveConflict"), action: () => { if (repoPath) openConflictResolver(repoPath, file.path); } });
    }
    items.push({ separator: true });
    // New files have no history yet.
    const tracked = !file.is_new && file.status !== "untracked";
    items.push({ label: tr("staging.menuFileHistory"), disabled: !tracked, action: () => showFileHistory(file.path) });
    items.push({ label: tr("staging.menuBlame"), disabled: !tracked || deleted, action: () => showBlame(file.path) });
    items.push({ separator: true });
    items.push({ label: tr("staging.menuOpenDefault"), disabled: deleted, action: () => openFile(file.path) });
    items.push({
      label: tr("staging.menuOpenEditor"),
      disabled: deleted,
      action: () => {
        if (repoPath) openRepoInEditor(repoPath, file.path);
      },
    });
    items.push({ label: tr("staging.menuReveal"), action: () => revealFile(file.path) });
    items.push({ label: tr("staging.menuExternalDiff"), disabled: !canDiff, action: () => externalDiff(file, area) });
    items.push({ separator: true });
    items.push({ label: tr("staging.menuCopyPath"), action: () => copyText(file.path.replace(/\/+$/, "")) });
    items.push({ label: tr("staging.menuCopyAbsolutePath"), action: () => copyText(absolutePath(file.path)) });
    if (area === "unstaged") {
      items.push({ separator: true });
      items.push(...ignoreItems(file.path, false));
    }
    return items;
  }

  function folderMenu(path: string, files: FileStatus[], area: Area): MenuItem[] {
    const items: MenuItem[] = [];
    if (area === "unstaged") {
      items.push({ label: tr("staging.menuStageFolder", { count: files.length }), action: () => stage(files) });
      items.push({ label: tr("staging.menuDiscardFolder"), danger: true, action: () => discard(files) });
    } else {
      items.push({ label: tr("staging.menuUnstageFolder", { count: files.length }), action: () => unstage(files) });
    }
    items.push({ separator: true });
    items.push({ label: tr("staging.menuReveal"), action: () => revealFile(path) });
    items.push({ label: tr("staging.menuCopyPath"), action: () => copyText(path) });
    items.push({ label: tr("staging.menuCopyAbsolutePath"), action: () => copyText(absolutePath(path)) });
    if (area === "unstaged") {
      items.push({ separator: true });
      items.push(...ignoreItems(path, true));
    }
    return items;
  }

  function openMenu(area: Area, target: MenuTarget, x: number, y: number) {
    const items =
      target.kind === "file" ? fileMenu(target.file, area) : folderMenu(target.path, target.files, area);
    menu = { x, y, items };
  }

  // ── Section-level actions (respect the filter) ───────────────────────

  function toggleTree() {
    updateSettings({ staging_tree_view: !$settings.staging_tree_view });
  }

  function focusFilter() {
    unstagedExpanded = true;
    stagedExpanded = true;
    filterInput?.focus();
    filterInput?.select();
  }

  function onFilterKey(e: KeyboardEvent) {
    if (e.key === "Escape" && filter) {
      e.preventDefault();
      e.stopPropagation();
      filter = "";
    }
  }

  onMount(() => {
    const offs = [
      onAction("staging_toggle_tree", toggleTree),
      onAction("staging_filter_files", focusFilter),
      onAction("staging_stage_all", () => stage(unstaged)),
      onAction("staging_unstage_all", () => unstage(staged)),
    ];
    return () => offs.forEach((off) => off());
  });
</script>

<div class="files-toolbar">
  <div class="filter-box">
    <Search size={12} />
    <input
      bind:this={filterInput}
      bind:value={filter}
      class="filter-input"
      type="text"
      placeholder={$t("staging.filterPlaceholder")}
      spellcheck="false"
      aria-label={$t("staging.filterLabel")}
      onkeydown={onFilterKey}
    />
    {#if filter}
      <button class="clear-btn" onclick={() => (filter = "")} title={$t("staging.clearFilter")} aria-label={$t("staging.clearFilter")}>
        <X size={12} />
      </button>
    {/if}
  </div>
  <button
    class="view-btn"
    onclick={toggleTree}
    title={treeView ? $t("staging.showFlatList") : $t("staging.showFolderTree")}
    aria-label={treeView ? $t("staging.showFlatList") : $t("staging.showFolderTree")}
    aria-pressed={treeView}
  >
    {#if treeView}
      <ListTree size={14} />
    {:else}
      <List size={14} />
    {/if}
  </button>
</div>

<!-- Unstaged files -->
<div class="file-section" style:--rows={unstagedExpanded ? Math.min(3, Math.max(1, unstaged.length)) : 0}>
  <div class="section-header">
    <button class="section-toggle" onclick={() => (unstagedExpanded = !unstagedExpanded)} aria-expanded={unstagedExpanded}>
      {#if unstagedExpanded}
        <ChevronDown size={14} />
      {:else}
        <ChevronRight size={14} />
      {/if}
      <span class="section-title">{$t("staging.unstaged")}</span>
      <span class="section-count">
        {filtering ? `${unstaged.length} / ${status.unstaged.length}` : status.unstaged.length}
      </span>
    </button>
    {#if unstaged.length > 0}
      <button
        class="stage-all-btn danger"
        onclick={() => discard(unstaged)}
        title={filtering ? $t("staging.discardShown", { count: unstaged.length }) : $t("staging.discardAll")}
        aria-label={filtering ? $t("staging.discardShown", { count: unstaged.length }) : $t("staging.discardAll")}
      >
        <Trash2 size={12} />
      </button>
      <button
        class="stage-all-btn"
        onclick={() => stage(unstaged)}
        title={filtering ? $t("staging.stageShown", { count: unstaged.length }) : $t("staging.stageAll")}
        aria-label={filtering ? $t("staging.stageShown", { count: unstaged.length }) : $t("staging.stageAll")}
      >
        <Plus size={12} />
      </button>
    {/if}
  </div>

  {#if unstagedExpanded}
    <FileList
      files={unstaged}
      label={$t("staging.unstaged")}
      tree={treeView}
      selectedPath={selectedFile?.area === "unstaged" ? selectedFile.path : null}
      emptyText={filtering && status.unstaged.length > 0 ? $t("staging.noMatchingFiles") : $t("staging.noUnstaged")}
      actions={unstagedActions}
      onselect={(f) => selectFile(f, "unstaged")}
      onmenu={(target, x, y) => openMenu("unstaged", target, x, y)}
    />
  {/if}
</div>

<!-- Staged files -->
<div class="file-section" style:--rows={stagedExpanded ? Math.min(3, Math.max(1, staged.length)) : 0}>
  <div class="section-header">
    <button class="section-toggle" onclick={() => (stagedExpanded = !stagedExpanded)} aria-expanded={stagedExpanded}>
      {#if stagedExpanded}
        <ChevronDown size={14} />
      {:else}
        <ChevronRight size={14} />
      {/if}
      <span class="section-title">{$t("staging.staged")}</span>
      <span class="section-count">
        {filtering ? `${staged.length} / ${status.staged.length}` : status.staged.length}
      </span>
    </button>
    {#if staged.length > 0}
      <button
        class="stage-all-btn danger"
        onclick={() => unstage(staged)}
        title={filtering ? $t("staging.unstageShown", { count: staged.length }) : $t("staging.unstageAll")}
        aria-label={filtering ? $t("staging.unstageShown", { count: staged.length }) : $t("staging.unstageAll")}
      >
        <Minus size={12} />
      </button>
    {/if}
  </div>

  {#if stagedExpanded}
    <FileList
      files={staged}
      label={$t("staging.staged")}
      tree={treeView}
      selectedPath={selectedFile?.area === "staged" ? selectedFile.path : null}
      emptyText={filtering && status.staged.length > 0 ? $t("staging.noMatchingFiles") : $t("staging.noStaged")}
      actions={stagedActions}
      onselect={(f) => selectFile(f, "staged")}
      onmenu={(target, x, y) => openMenu("staged", target, x, y)}
    />
  {/if}
</div>

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}

<style>
  .files-toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--color-border);
    flex-shrink: 0;
  }

  .filter-box {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 6px;
    height: 24px;
    border: 1px solid var(--color-border);
    border-radius: 4px;
    background: var(--color-bg);
    color: var(--color-text-muted);
  }

  .filter-box:focus-within {
    border-color: var(--ink-accent);
    box-shadow: inset 0 0 0 1px var(--ink-accent);
  }

  .filter-input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none; /* focus: shown by the box around it */
    background: transparent;
    color: var(--color-text-primary);
    font-size: 11px;
    font-family: var(--font-mono);
  }

  .filter-input::placeholder {
    color: var(--color-text-muted);
    font-family: var(--font-sans);
  }

  .clear-btn,
  .view-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: var(--color-text-muted);
    cursor: pointer;
    padding: 0;
    border-radius: 3px;
  }

  .clear-btn {
    width: 24px;
    height: 24px;
    margin-right: -6px;
  }

  .view-btn {
    width: 24px;
    height: 24px;
    border: 1px solid var(--color-border);
    background: var(--color-surface);
  }

  .clear-btn:hover,
  .view-btn:hover {
    color: var(--color-text-primary);
    background: var(--color-surface-elevated);
  }

  /* Sections give up height (their lists scroll) so the commit box below
     always stays reachable in short windows. */
  .file-section {
    flex-shrink: 1;
    /* The header and up to three rows (--rows) always stay visible. */
    min-height: calc(27px + var(--rows, 0) * 24px);
    display: flex;
    flex-direction: column;
  }

  .section-header {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    padding: 2px 8px;
    border-bottom: 1px solid var(--color-border);
    background: var(--color-surface);
    color: var(--color-text-muted);
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }

  .section-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    text-transform: inherit;
    letter-spacing: inherit;
    text-align: left;
    cursor: pointer;
  }

  /* The whole header row toggles, not just the text. */
  .section-toggle::before {
    content: "";
    position: absolute;
    inset: 0;
  }

  .section-header:hover {
    background: var(--color-surface-elevated);
  }

  .section-count {
    margin-left: auto;
    font-weight: 400;
  }

  .stage-all-btn {
    /* Above the toggle's click area. */
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 3px;
    background: transparent;
    color: var(--color-text-muted);
    cursor: pointer;
    padding: 0;
  }

  .stage-all-btn:hover {
    background: color-mix(in srgb, var(--color-accent) 20%, transparent);
    color: var(--ink-accent);
  }

  .stage-all-btn.danger:hover {
    background: var(--color-diff-del-bg);
    color: var(--color-diff-del-text);
  }
</style>
