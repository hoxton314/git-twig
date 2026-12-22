/** Submodule and worktree types. Re-exported by `types/git.ts`. */
import type { CommandResult } from "./common";


// ── Submodules ───────────────────────────────────────────────────────

export interface SubmoduleInfo {
  name: string;
  path: string;
  abs_path: string;
  url: string | null;
  branch: string | null;
  head_oid: string | null;
  workdir_oid: string | null;
  status: "uninitialized" | "out_of_date" | "dirty" | "up_to_date";
}

// ── Worktrees ────────────────────────────────────────────────────────

/** Result of `worktree_remove`. */
export interface RemoveWorktreeResult extends CommandResult {
  /** Refused because the worktree has changes; `force` discards them. */
  has_changes: boolean;
}

export interface WorktreeInfo {
  name: string | null;
  path: string;
  is_main: boolean;
  is_current: boolean;
  branch: string | null;
  head_short: string | null;
  is_locked: boolean;
  is_prunable: boolean;
}
