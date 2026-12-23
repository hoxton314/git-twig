<script lang="ts">
  /**
   * Context menu for commits in the graph, plus the keyboard / command-palette
   * actions that act on the selected commit. Mounted once by CommitGraph.
   */
  import { onMount } from "svelte";
  import ContextMenu, { type MenuItem } from "../shared/ContextMenu.svelte";
  import CreateBranchDialog from "./CreateBranchDialog.svelte";
  import SquashDialog from "./SquashDialog.svelte";
  import { toast } from "../../lib/stores/toasts";
  import CreateTagDialog from "../tags/CreateTagDialog.svelte";
  import { activeRepoPath } from "../../lib/stores/repos";
  import {
    branches,
    commitGraph,
    commitSelection,
    selectedCommitOid,
    selectedCommits,
  } from "../../lib/stores/graph";
  import { comparePair } from "../../lib/graphSelection";
  import {
    commitMenu,
    createBranchTarget,
    createTagTarget,
    squashTarget,
    undoHistoryOpen,
  } from "../../lib/stores/commitUi";
  import { openMenuAtFocus } from "../../lib/a11y/focus";
  import { onAction } from "../../lib/keybindings";
  import {
    checkoutCommitAction,
    cherryPickAction,
    cherryPickRangeAction,
    copyText,
    resetAction,
    revertAction,
  } from "../../lib/commitActions";
  import { pushTagAction } from "../../lib/tagActions";
  import { markBisect, startBisect } from "../../lib/bisectActions";
  import { openCodeSearch } from "../../lib/codeSearch";
  import { abortOperation, bisectState, operationState } from "../../lib/stores/operation";
  import {
    applyPatchAction,
    patchFileName,
    savePatchesAction,
    saveWorkingPatchAction,
  } from "../../lib/patchActions";
  import { openRebaseDialog, openInteractiveRebase } from "../../lib/stores/operation";
  import { searchResult } from "../../lib/stores/graphSearch";
  import type { CommitInfo } from "../../lib/types/git";
  import { t, tr } from "../../lib/i18n";

  const menu = $derived($commitMenu);
  const currentBranch = $derived($branches.find((b) => !b.is_remote && b.is_head) ?? null);

  function findCommit(oid: string | null): CommitInfo | null {
    if (!oid || oid === "__wip__") return null;
    return (
      $commitGraph?.entries.find((e) => e.commit.oid === oid)?.commit ??
      // Search results can lie beyond the loaded pages.
      $searchResult?.matches.find((m) => m.commit.oid === oid)?.commit ??
      null
    );
  }

  const menuCommit = $derived(menu ? findCommit(menu.oid) : null);

  // A commit that can't be found has no menu; forget it, or the menu would
  // pop up once a later page brings that commit in.
  $effect(() => {
    if (menu && !menuCommit) commitMenu.set(null);
  });

  function fullMessage(c: CommitInfo): string {
    return c.body.trim() ? `${c.summary}\n\n${c.body.trim()}` : c.summary;
  }

  function itemsFor(c: CommitInfo): MenuItem[] {
    const path = $activeRepoPath;
    if (!path) return [];
    const isHead = currentBranch?.oid === c.oid;
    const branch = currentBranch?.name ?? null;
    const resetTarget = branch ?? "HEAD";
    const label = `${c.short_oid} ${c.summary}`;
    return [
      { label: $t("commits.checkoutDetached"), action: () => checkoutCommitAction(path, c.oid) },
      {
        label: $t("commits.createBranchHere"),
        action: () => createBranchTarget.set({ oid: c.oid, label }),
      },
      { label: $t("commits.createTagHere"), action: () => createTagTarget.set({ oid: c.oid, label }) },
      { separator: true },
      { label: $t("commits.cherryPick"), disabled: isHead, action: () => cherryPickAction(path, c.oid) },
      { label: $t("commits.revert"), action: () => revertAction(path, c.oid) },
      { separator: true },
      {
        label: $t("commits.rebaseOnto", { branch: branch ?? "HEAD" }),
        disabled: isHead,
        action: () => openRebaseDialog(path, c.oid),
      },
      {
        label: $t("commits.interactiveRebase"),
        // Base is exclusive: start at the parent so this commit is included.
        action: () => openInteractiveRebase(path, c.parent_oids.length > 0 ? `${c.oid}^` : null),
      },
      { separator: true },
      {
        label: $t("commits.resetSoft", { target: resetTarget }),
        disabled: isHead,
        action: () => resetAction(path, c.oid, "soft", branch),
      },
      {
        label: $t("commits.resetMixed", { target: resetTarget }),
        disabled: isHead,
        action: () => resetAction(path, c.oid, "mixed", branch),
      },
      {
        label: $t("commits.resetHard", { target: resetTarget }),
        danger: true,
        action: () => resetAction(path, c.oid, "hard", branch),
      },
      { separator: true },
      { label: $t("commits.copySha"), action: () => copyText(c.oid, tr("commits.whatSha")) },
      { label: $t("commits.copyShortSha"), action: () => copyText(c.short_oid, tr("commits.whatShortSha")) },
      { label: $t("commits.copyMessage"), action: () => copyText(fullMessage(c), tr("commits.whatMessage")) },
      {
        label: $t("patches.saveAsPatch"),
        disabled: c.parent_oids.length > 1,
        action: () => savePatchesAction(path, [c.oid], { defaultName: patchFileName(c.short_oid, c.summary) }),
      },
      { separator: true },
      { label: $t("commits.searchCode"), action: () => openCodeSearch(c.oid, c.short_oid) },
      ...bisectItems(path, c),
      { separator: true },
      { label: $t("patches.applyFile"), action: () => applyPatchAction(path) },
      { label: $t("commits.undoHistory"), shortcut: "Ctrl+Shift+H", action: () => undoHistoryOpen.set(true) },
    ];
  }

  /** Bisect entries for one commit: start from it, or mark it. */
  function bisectItems(path: string, c: CommitInfo): MenuItem[] {
    const b = $bisectState;
    if ($operationState?.kind === "bisect" && b) {
      if (b.first_bad) return [];
      return [
        { label: $t("commits.bisectMark", { term: b.term_good }), action: () => markBisect(path, "good", c.oid) },
        { label: $t("commits.bisectMark", { term: b.term_bad }), action: () => markBisect(path, "bad", c.oid) },
        { label: $t("commits.bisectSkip"), action: () => markBisect(path, "skip", c.oid) },
      ];
    }
    if ($operationState && $operationState.kind !== "none") return [];
    return [
      { label: $t("commits.bisectStartBad"), action: () => startBisect(path, c.oid, null) },
      { label: $t("commits.bisectStartGood"), action: () => startBisect(path, null, c.oid) },
    ];
  }

  /** Menu for a right-click inside a multi-selection. */
  function multiItemsFor(c: CommitInfo, oids: string[]): MenuItem[] {
    const pair = comparePair(oids);
    const shorts = oids.map((o) => findCommit(o)?.short_oid ?? o.slice(0, 7));
    const path = $activeRepoPath;
    const items: MenuItem[] = [];
    if (path) {
      items.push(
        {
          label: $t("commits.cherryPickMany", { count: oids.length, branch: currentBranch?.name ?? "HEAD" }),
          action: () => cherryPickRangeAction(path, oids),
        },
        { label: $t("commits.squashMany", { count: oids.length }), action: () => squashTarget.set([...oids]) },
        { separator: true },
      );
    }
    if (path && pair && $operationState?.kind === "none") {
      items.push({
        label: $t("commits.bisectStartRange", { bad: pair.to.slice(0, 7), good: pair.from.slice(0, 7) }),
        action: () => startBisect(path, pair.to, pair.from),
      });
    }
    if (pair) {
      items.push(
        {
          label: $t("commits.copyRange"),
          action: () => copyText(`${pair.from}..${pair.to}`, tr("commits.whatRange")),
        },
        { separator: true },
      );
    }
    if (path) {
      items.push(
        { label: $t("patches.saveManyOne", { count: oids.length }), action: () => savePatchesAction(path, oids) },
        {
          label: $t("patches.saveManyFiles", { count: oids.length }),
          action: () => savePatchesAction(path, oids, { folder: true }),
        },
        { separator: true },
      );
    }
    items.push(
      { label: $t("commits.copyShas", { count: oids.length }), action: () => copyText(oids.join("\n"), tr("commits.whatShas")) },
      {
        label: $t("commits.copyShortShas", { count: oids.length }),
        action: () => copyText(shorts.join("\n"), tr("commits.whatShortShas")),
      },
      { separator: true },
      {
        label: $t("commits.selectOnly", { sha: c.short_oid }),
        action: () => {
          commitSelection.set({ oids: [], anchor: c.oid });
          selectedCommitOid.set(c.oid);
        },
      },
    );
    return items;
  }

  /** Open the menu for the selected commit, anchored to its row. */
  function openForSelected() {
    // Shift+F10 is global: outside the graph it opens the menu of whatever
    // has the focus (a tab, a branch, a file).
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest(".commit-graph")) {
      openMenuAtFocus();
      return;
    }
    const oid = $selectedCommitOid;
    if (oid === "__wip__") {
      const wip = document.getElementById("commit-row-wip");
      const r = wip?.getBoundingClientRect();
      if (r) wip?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 32, clientY: r.bottom }));
      return;
    }
    if (!findCommit(oid)) return;
    const row = document.querySelector<HTMLElement>(".commit-graph .commit-row.selected");
    const area = document.querySelector<HTMLElement>(".commit-graph");
    const rect = row?.getBoundingClientRect() ?? area?.getBoundingClientRect();
    if (!rect) return;
    const x = row ? rect.left + Math.min(240, rect.width / 3) : rect.left + rect.width / 2;
    const y = row ? rect.bottom : rect.top + rect.height / 3;
    commitMenu.set({ oid: oid as string, x, y });
  }

  /** Run `fn` with the active repo path, if any. */
  function inRepo(fn: (path: string) => unknown) {
    return () => {
      const path = $activeRepoPath;
      if (path) fn(path);
    };
  }

  /** Run `fn` with the active repo path and the selected commit, if any. */
  function withSelected(fn: (path: string, c: CommitInfo) => void) {
    return () => {
      const path = $activeRepoPath;
      const c = findCommit($selectedCommitOid);
      if (path && c) fn(path, c);
    };
  }

  onMount(() => {
    // The dedicated Menu key opens the menu when focus is in the graph.
    function onKeydown(e: KeyboardEvent) {
      if (e.key !== "ContextMenu" || e.defaultPrevented) return;
      const active = document.activeElement;
      if (!active?.closest(".commit-graph")) return;
      e.preventDefault();
      openForSelected();
    }
    window.addEventListener("keydown", onKeydown);

    const unsubs = [
      onAction("commit_context_menu", openForSelected),
      onAction(
        "branch_from_selected",
        withSelected((_, c) => createBranchTarget.set({ oid: c.oid, label: `${c.short_oid} ${c.summary}` })),
      ),
      onAction(
        "create_tag",
        withSelected((_, c) => createTagTarget.set({ oid: c.oid, label: `${c.short_oid} ${c.summary}` })),
      ),
      onAction(
        "cherry_pick_selected",
        withSelected((p, c) => {
          const oids = $selectedCommits;
          if (oids.length > 1) cherryPickRangeAction(p, oids);
          else cherryPickAction(p, c.oid);
        }),
      ),
      onAction(
        "squash_selected",
        withSelected(() => {
          const oids = $selectedCommits;
          if (oids.length > 1) squashTarget.set([...oids]);
          else toast("info", tr("commits.squashNeedsTwo"));
        }),
      ),
      onAction("revert_selected", withSelected((p, c) => revertAction(p, c.oid))),
      onAction(
        "copy_commit_sha",
        withSelected((_, c) => {
          const oids = $selectedCommits;
          if (oids.length > 1) copyText(oids.join("\n"), tr("commits.whatShas"));
          else copyText(c.oid, tr("commits.whatSha"));
        }),
      ),
      onAction(
        "save_patch_selected",
        withSelected((p, c) => {
          const oids = $selectedCommits;
          if (oids.length > 1) savePatchesAction(p, oids);
          else savePatchesAction(p, [c.oid], { defaultName: patchFileName(c.short_oid, c.summary) });
        }),
      ),
      onAction("save_working_patch", inRepo(saveWorkingPatchAction)),
      onAction("apply_patch", inRepo(applyPatchAction)),
      onAction("bisect_start", withSelected((p, c) => startBisect(p, c.oid, null))),
      onAction("bisect_good", inRepo((p) => markBisect(p, "good", null))),
      onAction("bisect_bad", inRepo((p) => markBisect(p, "bad", null))),
      onAction("bisect_skip", inRepo((p) => markBisect(p, "skip", null))),
      onAction(
        "bisect_reset",
        inRepo((p) => {
          if ($operationState?.kind === "bisect") abortOperation(p);
        }),
      ),
      onAction("push_all_tags", inRepo((p) => pushTagAction(p))),
    ];
    return () => {
      window.removeEventListener("keydown", onKeydown);
      unsubs.forEach((fn) => fn());
      commitMenu.set(null);
    };
  });
</script>

{#if menu && menuCommit}
  <ContextMenu
    x={menu.x}
    y={menu.y}
    items={$selectedCommits.length > 1 && $selectedCommits.includes(menuCommit.oid)
      ? multiItemsFor(menuCommit, $selectedCommits)
      : itemsFor(menuCommit)}
    onclose={() => commitMenu.set(null)}
  />
{/if}

<CreateBranchDialog />
<SquashDialog />
<CreateTagDialog />
