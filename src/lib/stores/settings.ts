import { writable, derived, get } from "svelte/store";
import type { AppSettings } from "../types/git";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { setOverrides } from "../keybindings";
import { diffViewMode } from "./ui";
import * as tauri from "../tauri";
import { activeRepoPath } from "./repos";
import { CUSTOM_PREFIX, isColor } from "../themes";
import { languageSetting } from "../i18n";
import { stepZoom, validZoom } from "../zoom";
import {
  effectiveSettings,
  sanitizeOverride,
  splitPatch,
  type OverridableKey,
  type RepoOverride,
  type RepoOverrides,
} from "../repoSettings";

const defaults: AppSettings = {
  default_repo_dir: null,
  auto_fetch_interval: 0,
  max_commits: 5000,
  confirm_destructive_ops: true,
  restore_tabs_on_startup: true,
  theme: "dark",
  accent_color: "#7aa2f7",
  zoom_percent: 100,
  font_size: 13,
  diff_font_size: 13,
  diff_view_mode: "unified",
  tab_size: 4,
  show_whitespace_changes: true,
  word_wrap_in_diffs: false,
  context_lines: 3,
  external_diff_tool: null,
  external_merge_tool: null,
  terminal_command: null,
  editor_command: null,
  keybinding_overrides: {},
  staging_tree_view: false,
  // Commit graph view
  graph_show_author: true,
  graph_show_date: true,
  graph_show_sha: true,
  graph_author_width: 120,
  graph_sha_width: 64,
  graph_date_width: 90,
  graph_date_format: "relative",
  graph_row_density: "normal",
  graph_hide_remotes: false,
  graph_current_branch_only: false,
  // App shell: fonts & updater
  ui_font_family: "",
  mono_font_family: "",
  check_updates_on_startup: true,
  skipped_update_version: null,
  // Hosting integrations
  github_https_auth: true,
  github_host: "github.com",
  github_api_url: "",
  gitlab_base_url: "https://gitlab.com",
  gitea_base_url: "",
  // Diff viewer: syntax highlighting
  syntax_highlighting: true,
  // Notifications
  notify_new_commits: "current",
  notify_ci: "all",
  custom_themes: [],
  language: "system",
};

/** Default values for every setting (used by reset/import). */
export const DEFAULT_SETTINGS: Readonly<AppSettings> = defaults;

/** Global settings, as saved in settings.json. Write via `updateSettings`. */
export const globalSettings = writable<AppSettings>({ ...defaults });

/** Per-repository overrides (repo path → overridden settings). */
export const repoOverrides = writable<RepoOverrides>({});

/**
 * Local changes not yet saved, replayed on top of a value another window
 * saved meanwhile, so neither window's change is lost.
 */
let pendingGlobal: ((s: AppSettings) => AppSettings)[] = [];
let pendingOverrides: ((o: RepoOverrides) => RepoOverrides)[] = [];

function changeGlobal(fn: (s: AppSettings) => AppSettings) {
  pendingGlobal.push(fn);
  globalSettings.update(fn);
}

function changeOverrides(fn: (o: RepoOverrides) => RepoOverrides) {
  pendingOverrides.push(fn);
  repoOverrides.update(fn);
}

/**
 * Effective settings for the active repository: the global settings with
 * its overrides applied. Read-only; this is what the app reads everywhere.
 */
export const settings = derived([globalSettings, repoOverrides, activeRepoPath], ([g, o, p]) =>
  effectiveSettings(g, o, p),
);

/** True once settings have been loaded from disk (or defaults applied). */
export const settingsReady = writable(false);

let saveTimeout: ReturnType<typeof setTimeout> | null = null;
let loaded = false;
/** Settings were read from disk, so saving them can't replace them by defaults. */
let globalLoaded = false;

/** Load settings from disk. Call once at startup. */
export async function loadSettings() {
  // What's on disk now is the baseline: nothing local is pending.
  pendingGlobal = [];
  pendingOverrides = [];
  try {
    const s = await tauri.loadSettings();
    // Merge over defaults so fields missing from older backends/files are filled.
    globalSettings.set({ ...defaults, ...s, keybinding_overrides: s.keybinding_overrides ?? {} });
    globalLoaded = true;
  } catch (e) {
    globalLoaded = false;
    console.error("Failed to load settings; using defaults, changes won't be saved this session:", e);
    globalSettings.set({ ...defaults });
  }
  repoLoaded = false;
  try {
    const raw = await tauri.loadRepoSettings();
    const g = get(globalSettings);
    const clean: RepoOverrides = {};
    for (const [path, o] of Object.entries(raw ?? {})) {
      const s = sanitizeOverride(o, g);
      if (Object.keys(s).length > 0) clean[path] = s;
    }
    repoLoaded = true;
    repoOverrides.set(clean);
  } catch (e) {
    // Don't save over a file we couldn't read: that would drop every repo's overrides.
    console.error("Failed to load repository settings; overrides won't be saved this session:", e);
  }
  // Apply the persisted default diff view at startup.
  diffViewMode.set(get(settings).diff_view_mode);
  loaded = true;
  settingsReady.set(true);
}

let repoSaveTimeout: ReturnType<typeof setTimeout> | null = null;
/** Overrides were read from disk, so saving them can't lose any. */
let repoLoaded = false;

function persistRepoOverrides() {
  if (!loaded || !repoLoaded) return;
  if (repoSaveTimeout) clearTimeout(repoSaveTimeout);
  repoSaveTimeout = setTimeout(() => {
    repoSaveTimeout = null;
    pendingOverrides = [];
    const value = get(repoOverrides) as Record<string, Record<string, unknown>>;
    tauri.saveRepoSettings(value).then(() => tauri.emitSync("repo-settings", value)).catch((e) => {
      console.error("Failed to save repository settings:", e);
    });
  }, 300);
}

/** Set while applying another window's saved value (no re-save / echo). */
let applyingRemote = false;

repoOverrides.subscribe(() => {
  if (!applyingRemote) persistRepoOverrides();
});

/** Take settings / overrides another window just saved. */
export function applyRemoteSettings(kind: "settings" | "repo-settings", payload: unknown) {
  applyingRemote = true;
  try {
    // Our unsaved changes go on top; the pending save then writes the merge.
    if (kind === "settings") {
      globalSettings.set(pendingGlobal.reduce((acc, f) => f(acc), { ...defaults, ...(payload as AppSettings) }));
    } else {
      repoOverrides.set(pendingOverrides.reduce((acc, f) => f(acc), payload as RepoOverrides));
    }
  } finally {
    applyingRemote = false;
  }
}

/** Override `key` for repository `path` (starting from the current effective value). */
export function setRepoOverride<K extends OverridableKey>(path: string, key: K, value: AppSettings[K]) {
  changeOverrides((all) => ({ ...all, [path]: { ...(all[path] ?? {}), [key]: value } as RepoOverride }));
}

/** Drop `path`'s override of `key` (back to the global value). */
export function clearRepoOverride(path: string, key: OverridableKey) {
  changeOverrides((all) => {
    const current = { ...(all[path] ?? {}) };
    delete current[key];
    const next = { ...all };
    if (Object.keys(current).length > 0) next[path] = current;
    else delete next[path];
    return next;
  });
}

/** Drop every override of repository `path`. */
export function clearRepoOverrides(path: string) {
  changeOverrides((all) => {
    const next = { ...all };
    delete next[path];
    return next;
  });
}

/** Persist current settings to disk (debounced). */
function persistSettings() {
  if (!loaded || !globalLoaded) return;
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    saveTimeout = null;
    pendingGlobal = [];
    const value = get(globalSettings);
    tauri.saveSettings(value).then(() => tauri.emitSync("settings", value)).catch((e) => {
      console.error("Failed to save settings:", e);
    });
  }, 300);
}

/**
 * Write any pending (debounced) settings to disk immediately. Use before
 * invoking backend commands that read settings.json themselves (e.g. GitHub).
 */
export async function flushSettings(): Promise<void> {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  if (!loaded) return;
  if (globalLoaded) {
    pendingGlobal = [];
    const value = get(globalSettings);
    await tauri.saveSettings(value);
    tauri.emitSync("settings", value);
  }
  if (repoSaveTimeout) {
    clearTimeout(repoSaveTimeout);
    repoSaveTimeout = null;
    if (repoLoaded) {
      pendingOverrides = [];
      const overrides = get(repoOverrides) as Record<string, Record<string, unknown>>;
      await tauri.saveRepoSettings(overrides);
      tauri.emitSync("repo-settings", overrides);
    }
  }
}

/** Zoom this window was last set to; a new webview starts at 100%. */
let appliedZoom = 100;

function applyZoom(percent: number) {
  if (percent === appliedZoom) return;
  appliedZoom = percent;
  getCurrentWebview()
    .setZoom(percent / 100)
    .catch((e) => console.error("Failed to set the zoom:", e));
}

/** One zoom level up (1) or down (-1), or back to 100% (0). */
export function changeZoom(dir: 1 | -1 | 0): void {
  const current = get(globalSettings).zoom_percent;
  updateGlobalSettings({ zoom_percent: dir === 0 ? 100 : stepZoom(current, dir) });
}

/** Colour tokens set by the current custom theme (cleared on switch). */
let appliedThemeTokens: string[] = [];

/** Apply visual settings to CSS custom properties. */
function applyVisualSettings(s: AppSettings) {
  const root = document.documentElement;
  const custom = s.theme.startsWith(CUSTOM_PREFIX)
    ? s.custom_themes?.find((t) => `${CUSTOM_PREFIX}${t.id}` === s.theme)
    : undefined;
  root.setAttribute("data-theme", custom ? custom.base : s.theme.startsWith(CUSTOM_PREFIX) ? "dark" : s.theme);
  for (const token of appliedThemeTokens) root.style.removeProperty(token);
  appliedThemeTokens = [];
  if (custom) {
    for (const [token, value] of Object.entries(custom.colors)) {
      // Validated on import / edit; checked again since settings.json is user-editable.
      if (value && isColor(value)) {
        root.style.setProperty(token, value);
        appliedThemeTokens.push(token);
      }
    }
  }
  root.style.setProperty("--color-accent", s.accent_color);
  applyZoom(validZoom(s.zoom_percent));
  root.style.setProperty("font-size", `${s.font_size}px`);
  root.style.setProperty("--diff-font-size", `${s.diff_font_size}px`);
  applyFontFamily(root, "--font-sans", s.ui_font_family, UI_FONT_FALLBACK);
  applyFontFamily(root, "--font-mono", s.mono_font_family, MONO_FONT_FALLBACK);
}

// ── Font families ────────────────────────────────────────────────────

/** Fallback stacks appended after a user-chosen font (mirror app.css). */
export const UI_FONT_FALLBACK =
  'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
export const MONO_FONT_FALLBACK =
  'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

const GENERIC_FAMILIES = new Set([
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui",
  "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "math", "emoji",
]);

/**
 * Turn a user-entered family list ("JetBrains Mono, Fira Code") into a safe
 * CSS font-family value: each name is quoted unless it is a generic family,
 * and characters that could escape the declaration are dropped.
 */
export function cssFontFamily(input: string): string {
  return input
    .split(",")
    .map((name) => name.replace(/[;{}<>\\"']/g, "").trim())
    .filter(Boolean)
    .map((name) => (GENERIC_FAMILIES.has(name.toLowerCase()) ? name.toLowerCase() : `"${name}"`))
    .join(", ");
}

function applyFontFamily(root: HTMLElement, prop: string, value: string | undefined, fallback: string) {
  const family = cssFontFamily(value ?? "");
  if (family) root.style.setProperty(prop, `${family}, ${fallback}`);
  else root.style.removeProperty(prop);
}

globalSettings.subscribe(() => {
  if (!applyingRemote) persistSettings();
});

settings.subscribe((s) => {
  applyVisualSettings(s);
  setOverrides(s.keybinding_overrides ?? {});
  languageSetting.set(s.language ?? "system");
  // Diff viewer: context lines / whitespace apply to every diff read.
  tauri.setDiffReadDefaults({
    context_lines: s.context_lines,
    ignore_whitespace: !s.show_whitespace_changes,
  });
});

/**
 * Update settings and auto-save. Keys the active repository overrides
 * update its override (so a toggle keeps working in that repository);
 * everything else updates the global settings.
 */
export function updateSettings(patch: Partial<AppSettings>) {
  const path = get(activeRepoPath);
  const { global, repo } = splitPatch(patch, get(repoOverrides), path);
  if (Object.keys(global).length > 0) changeGlobal((s) => ({ ...s, ...global }));
  if (path && Object.keys(repo).length > 0) {
    changeOverrides((all) => ({ ...all, [path]: { ...(all[path] ?? {}), ...repo } }));
  }
}

/**
 * Like `updateGlobalSettings`, but computed from the current value, so the
 * change also merges correctly over another window's save (lists, maps).
 */
export function updateGlobalSettingsWith(fn: (s: AppSettings) => Partial<AppSettings>) {
  changeGlobal((s) => ({ ...s, ...fn(s) }));
}

/** Update the global settings only (the Settings screen edits these). */
export function updateGlobalSettings(patch: Partial<AppSettings>) {
  changeGlobal((s) => ({ ...s, ...patch }));
}

/** Replace all global settings (import / reset). Overrides are kept. */
export function replaceGlobalSettings(next: AppSettings) {
  changeGlobal(() => next);
}
