import { writable, derived, get } from "svelte/store";
import type { RepoInfo } from "../types/git";
import * as tauri from "../tauri";
import { sidebarWidth, stagingWidth, diffPanelRatio, currentView } from "./ui";
import { recordRecentRepo } from "./repoHistory";

/** All open repos, keyed by path. */
export const openRepos = writable<Map<string, RepoInfo>>(new Map());

/** Path of the currently active (visible) tab. */
export const activeRepoPath = writable<string | null>(null);

/** Derived: the RepoInfo for the active tab. */
export const activeRepo = derived(
  [openRepos, activeRepoPath],
  ([$repos, $path]) => ($path ? $repos.get($path) ?? null : null)
);

/** Add a repo to the open set and make it active. */
export function addRepo(info: RepoInfo) {
  openRepos.update((m) => {
    m.set(info.path, info);
    return m;
  });
  activeRepoPath.set(info.path);
  // Opening a repo from the Settings screen (e.g. via the tab "+" menu)
  // must leave Settings, otherwise the new tab is active but hidden.
  currentView.set("repos");
  recordRecentRepo(info);
}

/**
 * Move an open tab to `toIndex` (clamped). Tab order is the Map's insertion
 * order, which the session persists, so the new order survives restarts.
 */
export function moveRepo(path: string, toIndex: number) {
  openRepos.update((m) => {
    const entries = [...m.entries()];
    const from = entries.findIndex(([p]) => p === path);
    if (from === -1) return m;
    const to = Math.max(0, Math.min(entries.length - 1, toIndex));
    if (from === to) return m;
    const [moved] = entries.splice(from, 1);
    entries.splice(to, 0, moved);
    return new Map(entries);
  });
}

/** Remove a repo tab. Switches to the nearest remaining tab. */
export function removeRepo(path: string) {
  openRepos.update((m) => {
    const keys = [...m.keys()];
    const idx = keys.indexOf(path);
    m.delete(path);

    // If we just closed the active tab, pick an adjacent one
    activeRepoPath.update((current) => {
      if (current !== path) return current;
      const remaining = [...m.keys()];
      if (remaining.length === 0) return null;
      return remaining[Math.min(idx, remaining.length - 1)];
    });
    return m;
  });
}

/**
 * The repo that was active when Settings was opened. Settings has no active
 * repo (its tab isn't shown, and repo shortcuts must not act on it), but its
 * "This repository" page and Back button refer to this one.
 */
export const settingsRepoPath = writable<string | null>(null);

export function openSettings() {
  if (get(currentView) !== "settings") settingsRepoPath.set(get(activeRepoPath));
  currentView.set("settings");
  activeRepoPath.set(null);
}

/** Leave Settings for the repo it was opened from (if its tab is still open). */
export function closeSettings() {
  const path = get(settingsRepoPath);
  if (path && get(openRepos).has(path)) activeRepoPath.set(path);
  currentView.set("repos");
}

/** Update the info for an already-open repo (e.g. after checkout). */
export function updateRepo(info: RepoInfo) {
  openRepos.update((m) => {
    m.set(info.path, info);
    return m;
  });
}

// ── Session persistence ──────────────────────────────────────────────

let saveTimeout: ReturnType<typeof setTimeout> | null = null;
let sessionReady = false;

function persistSession() {
  if (!sessionReady) return;
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => void saveSessionNow(), 300);
}

async function saveSessionNow() {
  saveTimeout = null;
  try {
    await tauri.saveSession(
      [...get(openRepos).keys()],
      get(activeRepoPath) ?? get(settingsRepoPath),
      get(sidebarWidth),
      get(stagingWidth),
      get(diffPanelRatio),
    );
  } catch (e) {
    console.error("Failed to save session:", e);
  }
}

/** Write a pending (debounced) save now, before the app quits. */
export async function flushSession(): Promise<void> {
  if (!saveTimeout) return;
  clearTimeout(saveTimeout);
  await saveSessionNow();
}

/** The window is closing: drop a pending save and save nothing more. */
export function stopSessionSaving() {
  sessionReady = false;
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = null;
}

openRepos.subscribe(() => persistSession());
activeRepoPath.subscribe(() => persistSession());
sidebarWidth.subscribe(() => persistSession());
stagingWidth.subscribe(() => persistSession());
diffPanelRatio.subscribe(() => persistSession());

/**
 * Restore previously open repos from disk. Call once at startup, after
 * settings are loaded. When `restoreTabs` is false only the layout is restored.
 */
export async function restoreSession(restoreTabs: boolean = true) {
  try {
    const session = await tauri.loadSession();

    // Restore layout values before opening repos
    if (session.sidebar_width != null) sidebarWidth.set(session.sidebar_width);
    if (session.staging_width != null) stagingWidth.set(session.staging_width);
    if (session.diff_panel_ratio != null) diffPanelRatio.set(session.diff_panel_ratio);

    if (!restoreTabs || session.paths.length === 0) {
      sessionReady = true;
      return;
    }

    // Open all repos in parallel, but insert them in their saved tab order.
    // Repos that no longer exist or aren't accessible are skipped.
    const results = await Promise.allSettled(session.paths.map((p) => tauri.openRepo(p)));
    openRepos.update((m) => {
      for (const r of results) {
        if (r.status === "fulfilled") m.set(r.value.path, r.value);
      }
      return m;
    });

    // Restore active tab (fall back to first open repo)
    const repos = get(openRepos);
    if (session.active && repos.has(session.active)) {
      activeRepoPath.set(session.active);
    } else if (repos.size > 0) {
      activeRepoPath.set([...repos.keys()][0]);
    }
  } catch {
    // No saved session or corrupt file — start fresh
  }
  sessionReady = true;
  // Persist once so deleted/inaccessible repo paths are dropped from disk.
  persistSession();
}
