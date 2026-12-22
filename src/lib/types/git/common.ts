/** Shared IPC result types. Re-exported by `types/git.ts`. */

// ── Command results ───────────────────────────────────────────────────

export interface CommandResult {
  success: boolean;
  message: string;
}

/** Result of `pull`. */
export interface PullResult extends CommandResult {
  /**
   * The pull worked, but the auto-stashed local changes could not be put back
   * cleanly and are still in the stash.
   */
  stash_conflict: boolean;
}

/** Result of `delete_branch`. */
export interface DeleteBranchResult extends CommandResult {
  /** Refused because the branch has unmerged commits; `force` deletes it. */
  not_merged: boolean;
}

/** A commit from the staging panel, with what its hooks printed. */
export interface CommitResult extends CommandResult {
  /** Executable commit hooks installed for this commit (pre-commit, …). */
  hooks: string[];
  /** On success: what hooks (and git) printed, when anything. */
  hook_output: string | null;
}
