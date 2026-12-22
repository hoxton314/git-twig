//! Worktree commands.

use tauri::State;

use crate::error::TwigError;
use crate::git::worktrees::{self, WorktreeInfo};
use crate::git::writer::has_uncommitted_changes;
use crate::state::AppState;

use super::staging::CommandResult;

#[tauri::command]
pub async fn list_worktrees(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<WorktreeInfo>, TwigError> {
    state.read_repo(&path, worktrees::list_worktrees).await
}

#[tauri::command]
pub async fn worktree_add(
    state: State<'_, AppState>,
    path: String,
    worktree_path: String,
    commitish: Option<String>,
    new_branch: Option<String>,
) -> Result<CommandResult, TwigError> {
    let repo_path = state.repo_path(&path)?;
    Ok(worktrees::worktree_add(
        &repo_path,
        &worktree_path,
        commitish.as_deref(),
        new_branch.as_deref(),
    )
    .await?
    .into())
}

/// Result of [`worktree_remove`].
#[derive(Debug, serde::Serialize)]
pub struct RemoveWorktreeResult {
    #[serde(flatten)]
    pub result: CommandResult,
    /// Refused because the worktree has changes; `force` discards them.
    pub has_changes: bool,
}

#[tauri::command]
pub async fn worktree_remove(
    state: State<'_, AppState>,
    path: String,
    worktree_path: String,
    force: bool,
) -> Result<RemoveWorktreeResult, TwigError> {
    let repo_path = state.repo_path(&path)?;
    let out = worktrees::worktree_remove(&repo_path, &worktree_path, force).await?;
    let has_changes = !out.success
        && !force
        && has_uncommitted_changes(std::path::Path::new(&worktree_path)).await.unwrap_or(false);
    Ok(RemoveWorktreeResult { result: out.into(), has_changes })
}

#[tauri::command]
pub async fn worktree_prune(
    state: State<'_, AppState>,
    path: String,
) -> Result<CommandResult, TwigError> {
    let repo_path = state.repo_path(&path)?;
    Ok(worktrees::worktree_prune(&repo_path).await?.into())
}
