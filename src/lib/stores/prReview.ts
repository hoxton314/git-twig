/**
 * The review a user is writing on a pull request. Line comments and the
 * summary are kept per PR (in localStorage) until submitted, so neither
 * switching PRs nor closing the panel or the app loses them.
 */
import { get, writable } from "svelte/store";
import type { DiffLine } from "../types/git";
import type { DiffSide, HostedRemote, LineComment, PrFile, PrThread } from "../types/hosting";

export interface DraftComment extends LineComment {
  id: string;
  /** Content of the commented line, to find it again after new commits. */
  text: string;
}

export interface ReviewDraft {
  body: string;
  comments: DraftComment[];
}

const STORAGE_KEY = "twig.prReviews";
const EMPTY: ReviewDraft = { body: "", comments: [] };

function load(): Record<string, ReviewDraft> {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    const valid = Object.entries(v ?? {}).filter(([, d]) => Array.isArray((d as ReviewDraft)?.comments));
    return Object.fromEntries(valid) as Record<string, ReviewDraft>;
  } catch {
    return {};
  }
}

/** Drafts by `prKey`. */
export const reviewDrafts = writable<Record<string, ReviewDraft>>(load());

/** Identifies a PR across remotes and clones of the same project. */
export function prKey(remote: HostedRemote, number: number): string {
  return `${remote.provider}:${remote.host}/${remote.project_path}#${number}`;
}

export function draftOf(drafts: Record<string, ReviewDraft>, key: string): ReviewDraft {
  return drafts[key] ?? EMPTY;
}

export function updateDraft(key: string, change: (d: ReviewDraft) => ReviewDraft) {
  reviewDrafts.update((all) => {
    const { [key]: old, ...rest } = all;
    const next = change(old ?? EMPTY);
    return next.body || next.comments.length ? { ...rest, [key]: next } : rest;
  });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(get(reviewDrafts)));
  } catch {
    // Storage full or disabled: the draft lives until the app closes.
  }
}

/** Drop what was submitted; anything written in the meantime stays. */
export function clearSubmitted(key: string, sent: ReviewDraft) {
  const ids = new Set(sent.comments.map((c) => c.id));
  updateDraft(key, (d) => ({
    body: d.body === sent.body ? "" : d.body,
    comments: d.comments.filter((c) => !ids.has(c.id)),
  }));
}

// ── Text in open comment boxes ──────────────────────────────────────
// Kept while the app runs, for boxes that get unmounted with their tab.

const unsent = new Map<string, string>();

export function unsentText(key: string): string {
  return unsent.get(key) ?? "";
}

export function rememberText(key: string, text: string) {
  if (text) unsent.set(key, text);
  else unsent.delete(key);
}

/** What follows `prefix` in the keys of boxes with text in them. */
export function unsentKeys(prefix: string): string[] {
  return [...unsent.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
}

// ── Lines ───────────────────────────────────────────────────────────

type LineRef = Pick<DiffLine, "old_lineno" | "new_lineno" | "content">;

/** Side and line number that stand for a diff line; unchanged lines use the new side. */
export function anchorOf(line: { old_lineno: number | null; new_lineno: number | null }): string {
  return line.new_lineno !== null ? `new:${line.new_lineno}` : `old:${line.old_lineno}`;
}

export function draftAnchor(c: LineComment): string {
  return anchorOf({ old_lineno: c.old_line, new_lineno: c.new_line });
}

export function isOnLine(at: { side: DiffSide; line: number | null }, l: DiffLine): boolean {
  return at.line !== null && at.line === (at.side === "new" ? l.new_lineno : l.old_lineno);
}

export function lineComment(file: Pick<PrFile, "path" | "old_path">, line: LineRef, body: string): DraftComment {
  return {
    id: crypto.randomUUID(),
    path: file.path,
    old_path: file.old_path,
    old_line: line.old_lineno,
    new_line: line.new_lineno,
    text: line.content,
    body,
  };
}

const linesOf = (file: PrFile): DiffLine[] => file.hunks.flatMap((h) => h.lines);

/** The threads of a file: those with a line in its diff, and the rest. */
export function placeThreads(file: PrFile, threads: PrThread[]): { placed: PrThread[]; loose: PrThread[] } {
  const own = threads.filter((t) => t.path === file.path && !t.outdated);
  const lines = linesOf(file);
  const placed = own.filter((t) => lines.some((l) => isOnLine(t, l)));
  return { placed, loose: own.filter((t) => !placed.includes(t)) };
}

/**
 * Where a draft belongs in the current diff: its line if that still reads
 * the same, else the only line of its side that does. Null when it is gone.
 */
function locate(c: DraftComment, files: PrFile[]): { file: PrFile; line: DiffLine } | null {
  const file = files.find((f) => f.path === c.path);
  if (!file) return null;
  const same = linesOf(file).filter(
    (l) => l.content === c.text && (c.new_line === null) === (l.new_lineno === null) && (l.new_lineno ?? l.old_lineno) !== null,
  );
  const line = same.find((l) => anchorOf(l) === draftAnchor(c)) ?? (same.length === 1 ? same[0] : null);
  return line && { file, line };
}

/** Identifies the comment box of a line, including what the line says. */
export function boxKey(path: string, l: LineRef): string {
  return JSON.stringify([path, l.old_lineno, l.new_lineno, l.content]);
}

/**
 * Boxes to reopen from their `boxKey`s, and the keys whose line changed. The
 * text of those becomes a draft (`draftFromBox`), which can follow the line.
 */
export function reopenBoxes(keys: string[], files: PrFile[]): { open: string[]; moved: string[] } {
  const present = new Set(keys.length ? files.flatMap((f) => linesOf(f).map((l) => boxKey(f.path, l))) : []);
  return { open: keys.filter((k) => present.has(k)), moved: keys.filter((k) => !present.has(k)) };
}

export function draftFromBox(key: string, body: string): DraftComment {
  const [path, old_lineno, new_lineno, content] = JSON.parse(key);
  return lineComment({ path, old_path: null }, { old_lineno, new_lineno, content }, body);
}

/** Move drafts along with their lines; `lost` are the ones without a line. */
export function reanchor(comments: DraftComment[], files: PrFile[]): { comments: DraftComment[]; lost: DraftComment[] } {
  const lost: DraftComment[] = [];
  const moved = comments.map((c) => {
    const at = locate(c, files);
    if (!at) {
      lost.push(c);
      return c;
    }
    return { ...c, old_path: at.file.old_path, old_line: at.line.old_lineno, new_line: at.line.new_lineno };
  });
  return { comments: moved, lost };
}
