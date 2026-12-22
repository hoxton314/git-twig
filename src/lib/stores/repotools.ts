/**
 * Submodules & worktrees of the active repo, plus shared actions
 * (open as tab, update/sync, add-worktree dialog).
 */
import { writable, get } from "svelte/store";
import type { SubmoduleInfo, WorktreeInfo } from "../types/git";
import * as tauri from "../tauri";
import { activeRepoPath, addRepo } from "./repos";
import { commitGraph, refreshAll } from "./graph";
import { toast, toastError } from "./toasts";
import { tr } from "../i18n";

export const submodules = writable<SubmoduleInfo[]>([]);
export const worktrees = writable<WorktreeInfo[]>([]);

/** Whether the "Add worktree" dialog is open. */
export const addWorktreeOpen = writable(false);

let gen = 0;

/** Reload submodules and worktrees of `p` (shown only while it is the active repo). */
export async function refreshRepoTools(p: string) {
  // Not for a background tab: it would cancel the visible repo's load.
  if (p !== get(activeRepoPath)) return;
  const g = ++gen;
  const [subs, wts] = await Promise.allSettled([tauri.listSubmodules(p), tauri.listWorktrees(p)]);
  if (g !== gen || get(activeRepoPath) !== p) return;
  submodules.set(subs.status === "fulfilled" ? subs.value : []);
  worktrees.set(wts.status === "fulfilled" ? wts.value : []);
}

// Reset on tab switch; reload whenever the graph is (re)loaded, which
// happens on every refresh (focus, fetch, checkout, ...).
let lastPath: string | null = null;
activeRepoPath.subscribe((p) => {
  if (p === lastPath) return;
  lastPath = p;
  submodules.set([]);
  worktrees.set([]);
  // The dialog is filled in for one repository.
  addWorktreeOpen.set(false);
});
commitGraph.subscribe((g) => {
  const p = get(activeRepoPath);
  if (g && p) refreshRepoTools(p);
});

/** Open a directory (submodule / worktree) as a new repo tab. */
export async function openAsTab(dir: string) {
  try {
    const info = await tauri.openRepo(dir);
    addRepo(info);
  } catch (err) {
    toastError(tr("worktrees.openRepoFailed"), err);
  }
}

async function runOp(
  p: string,
  title: string,
  op: () => Promise<{ success: boolean; message: string }>,
  okMsg: string,
) {
  try {
    const res = await op();
    if (res.success) toast("success", okMsg);
    else toast("error", res.message.trim() || tr("worktrees.unknownError"), { title });
  } catch (err) {
    toastError(title, err);
  } finally {
    await refreshRepoTools(p);
    refreshAll(p);
  }
}

let submoduleBusy = false;

export async function updateSubmodules(p: string, subPath: string | null) {
  if (submoduleBusy) return;
  submoduleBusy = true;
  try {
    toast("info", subPath ? tr("worktrees.submoduleUpdating", { path: subPath }) : tr("worktrees.submodulesUpdating"), { duration: 2000 });
    await runOp(
      p,
      tr("worktrees.submoduleUpdateFailed"),
      () => tauri.submoduleUpdate(p, subPath ?? undefined),
      subPath ? tr("worktrees.submoduleUpdated", { path: subPath }) : tr("worktrees.submodulesUpdated"),
    );
  } finally {
    submoduleBusy = false;
  }
}

export async function syncSubmodules(p: string, subPath: string | null) {
  await runOp(p, tr("worktrees.submoduleSyncFailed"), () => tauri.submoduleSync(p, subPath ?? undefined), tr("worktrees.submodulesSynced"));
}
