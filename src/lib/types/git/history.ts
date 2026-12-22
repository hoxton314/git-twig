/** Commit ops, reflog, tags, conflicts, rebase, file history and blame types. Re-exported by `types/git.ts`. */
import type { CommitInfo } from "./graph";

// ── Commit operations, undo history (reflog), tags ───────────────────

export type ResetMode = "soft" | "mixed" | "hard" | "keep";

/** Where HEAD points: its commit, and its branch unless detached. */
export interface HeadState {
  oid: string | null;
  branch: string | null;
}

export interface CommitOpResult {
  success: boolean;
  message: string;
  /** Cherry-pick/revert stopped on conflicts; repo is left mid-operation. */
  conflicted: boolean;
  previous_head: string | null;
  previous_branch: string | null;
  /** Stash commit created to keep uncommitted changes, if any. */
  stash_oid: string | null;
  /** Where the operation left HEAD; pass it back when undoing. */
  new_head: HeadState;
}

/** Result of cherry-picking several commits. */
export interface PickManyResult extends CommitOpResult {
  /** Commits applied before stopping (all of them on success). */
  picked: number;
  /** Commits left out because HEAD already contains them. */
  skipped: string[];
  /** Stopped on a commit whose changes HEAD already has (not a conflict). */
  empty: boolean;
}

export interface ReflogEntry {
  index: number;
  old_oid: string;
  new_oid: string;
  short_new_oid: string;
  action: string;
  message: string;
  timestamp: number;
  commit_summary: string | null;
  checkout_branch: string | null;
}

export interface TagInfo {
  name: string;
  target_oid: string | null;
  short_target_oid: string | null;
  annotated: boolean;
  message: string | null;
  tagger_name: string | null;
  timestamp: number;
  commit_summary: string | null;
}

// ── Conflict resolution & history rewriting (rebase, force push) ────

export type OperationKind =
  | "none"
  | "merge"
  | "rebase"
  | "cherry_pick"
  | "revert"
  | "am"
  | "bisect";

export interface ConflictFile {
  path: string;
  kind:
    | "both_modified"
    | "both_added"
    | "deleted_by_us"
    | "deleted_by_them"
    | "added_by_us"
    | "added_by_them"
    | "both_deleted";
  has_base: boolean;
  has_ours: boolean;
  has_theirs: boolean;
}

export interface RepoOperationState {
  kind: OperationKind;
  interactive: boolean;
  conflicts: ConflictFile[];
  message: string | null;
  head_name: string | null;
  onto: string | null;
  step: number | null;
  total: number | null;
  current_commit: string | null;
  current_subject: string | null;
  stopped_for_edit: boolean;
  can_skip: boolean;
  ours_label: string;
  theirs_label: string;
}

export interface ConflictVersions {
  path: string;
  base: string | null;
  ours: string | null;
  theirs: string | null;
  merged: string | null;
  is_binary: boolean;
  too_large: boolean;
  /** Some version is not UTF-8; no text is sent (editing would corrupt it). */
  not_utf8: boolean;
  /** The path is a symbolic link on some side. */
  is_symlink: boolean;
}

export interface RebaseCommit {
  oid: string;
  short_oid: string;
  summary: string;
  message: string;
  author_name: string;
  timestamp: number;
  /** The new base already has this change (same patch id). */
  already_upstream: boolean;
}

/** Code search (`git grep`) options. */
export interface GrepOptions {
  pattern: string;
  regex: boolean;
  ignore_case: boolean;
  whole_word: boolean;
  /** Search this commit instead of the working tree. */
  rev: string | null;
  paths: string[];
  max_results?: number | null;
}

export interface GrepFile {
  path: string;
  matches: { line: number; text: string }[];
}

export interface GrepResult {
  files: GrepFile[];
  total: number;
  /** The match limit was hit. */
  truncated: boolean;
}

/** A bisect in progress. */
export interface BisectInfo {
  /** "bad" unless custom terms were used (e.g. "new"). */
  term_bad: string;
  term_good: string;
  bad: string | null;
  good: string[];
  skipped: string[];
  /** HEAD: the commit being tested. */
  current: string | null;
  current_subject: string | null;
  /** Candidates left (including the bad end), once both ends are known. */
  remaining: number | null;
  /** git's estimate of the steps left. */
  steps: number | null;
  /** Set once narrowed down to one commit. */
  first_bad: string | null;
  first_bad_subject: string | null;
}

/** Summary of a patch file before applying it. */
export interface PatchInfo {
  /** "mbox" (format-patch, applied with git am) or "diff". */
  kind: "mbox" | "diff";
  /** Number of commits (mails) in an mbox. */
  count: number;
  /** Their subjects, in order (the first 50). */
  commits: string[];
  /** `git apply --stat` summary. */
  stat: string;
  /** Plain diffs: whether it applies cleanly (null for mbox). */
  applies_cleanly: boolean | null;
  check_error: string | null;
}

export interface ApplyPatchResult {
  success: boolean;
  message: string;
  mode: "am" | "apply" | "apply-3way";
  /** Left conflicted files to resolve. */
  conflicted: boolean;
  /** git am stopped part-way and is in progress (banner). */
  stopped: boolean;
}

/** A validated "squash these commits" plan. */
export interface SquashPlan {
  count: number;
  /** Parent of the oldest squashed commit (null when it is the root). */
  base: string | null;
  /** Oldest squashed commit. */
  first: string;
  /** The squashed commits' messages, oldest first. */
  message: string;
  /** Newer commits rebased on top. */
  later: number;
  /** Remote-tracking branches that already contain the commits. */
  pushed_to: string[];
  /** The remote check stopped early; `pushed_to` may be incomplete. */
  pushed_unknown: boolean;
}

export interface RebaseCommitList {
  commits: RebaseCommit[];
  merges_skipped: number;
  base_oid: string | null;
  /** Base is not an ancestor of HEAD: an unchanged todo still moves the branch. */
  onto_new_base: boolean;
}

export type RebaseAction = "pick" | "reword" | "edit" | "squash" | "fixup" | "drop";

export interface RebaseTodoItem {
  oid: string;
  action: RebaseAction;
  message: string | null;
}

// ── File history & blame ─────────────────────────────────────────────

export interface FileHistoryEntry {
  commit: CommitInfo;
  /** Path of the file in this commit. */
  path: string;
  /** Previous path when this commit renamed the file. */
  old_path: string | null;
  status: "added" | "modified" | "deleted" | "renamed";
}

export interface FileHistoryPage {
  entries: FileHistoryEntry[];
  has_more: boolean;
}

export interface BlameHunk {
  oid: string;
  short_oid: string;
  author_name: string;
  author_email: string;
  timestamp: number;
  summary: string;
  /** 1-based first line in the blamed file. */
  start_line: number;
  line_count: number;
  orig_path: string;
  orig_start_line: number;
  is_boundary: boolean;
  /** The file's path in that commit's parent; null when the commit added it. */
  prev_path: string | null;
}

export interface BlameResult {
  path: string;
  rev_oid: string;
  rev_short: string;
  lines: string[];
  hunks: BlameHunk[];
}
