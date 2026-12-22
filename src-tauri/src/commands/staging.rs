use serde::Serialize;
use tauri::State;

use crate::error::TwigError;
use crate::git::writer::GitOutput;
use crate::git::{reader, writer};
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct CommandResult {
    pub success: bool,
    pub message: String,
}

impl From<GitOutput> for CommandResult {
    /// Surface stdout on success and git's explanation on failure.
    fn from(output: GitOutput) -> Self {
        CommandResult {
            success: output.success,
            message: if output.success { output.stdout } else { output.failure_message() },
        }
    }
}

/// Get the working directory status (staged + unstaged file lists).
#[tauri::command]
pub async fn get_working_status(
    state: State<'_, AppState>,
    path: String,
) -> Result<reader::WorkingStatus, TwigError> {
    state.read_repo(&path, reader::read_working_status).await
}

/// Get the staged diff, optionally for a single file.
#[tauri::command]
pub async fn get_staged_diff(
    state: State<'_, AppState>,
    path: String,
    file_path: Option<String>,
    options: Option<reader::DiffReadOptions>,
) -> Result<Vec<reader::DiffFile>, TwigError> {
    let options = options.unwrap_or_default();
    state
        .read_repo(&path, move |repo| {
            reader::read_staged_diff_with(repo, file_path.as_deref(), &options)
        })
        .await
}

/// Get the unstaged diff, optionally for a single file.
#[tauri::command]
pub async fn get_unstaged_diff(
    state: State<'_, AppState>,
    path: String,
    file_path: Option<String>,
    options: Option<reader::DiffReadOptions>,
) -> Result<Vec<reader::DiffFile>, TwigError> {
    let options = options.unwrap_or_default();
    state
        .read_repo(&path, move |repo| {
            reader::read_unstaged_diff_with(repo, file_path.as_deref(), &options)
        })
        .await
}

/// Stage files by path.
#[tauri::command]
pub async fn stage_files(
    state: State<'_, AppState>,
    path: String,
    files: Vec<String>,
) -> Result<CommandResult, TwigError> {
    let repo_path = state.repo_path(&path)?;

    if files.is_empty() {
        return Ok(CommandResult { success: true, message: String::new() });
    }
    let file_refs: Vec<&str> = files.iter().map(|s| s.as_str()).collect();
    let output = writer::stage_files(&repo_path, &file_refs).await?;
    Ok(output.into())
}

/// Unstage files by path.
#[tauri::command]
pub async fn unstage_files(
    state: State<'_, AppState>,
    path: String,
    files: Vec<String>,
) -> Result<CommandResult, TwigError> {
    let repo_path = state.repo_path(&path)?;

    if files.is_empty() {
        return Ok(CommandResult { success: true, message: String::new() });
    }
    let file_refs: Vec<&str> = files.iter().map(|s| s.as_str()).collect();
    let output = writer::unstage_files(&repo_path, &file_refs).await?;
    Ok(output.into())
}

/// Create a commit with the given message.
#[tauri::command]
pub async fn create_commit(
    state: State<'_, AppState>,
    path: String,
    message: String,
) -> Result<CommandResult, TwigError> {
    let repo_path = state.repo_path(&path)?;

    let output = writer::commit(&repo_path, &message).await?;
    Ok(crate::commands::signing::commit_result(output))
}

/// Undo the last commit, keeping changes staged.
#[tauri::command]
pub async fn undo_commit(
    state: State<'_, AppState>,
    path: String,
) -> Result<CommandResult, TwigError> {
    let repo_path = state.repo_path(&path)?;

    // Reads open a fresh repository handle per call (see
    // `AppState::read_repo`), so no cached handle needs refreshing here.
    let output = writer::undo_last_commit(&repo_path).await?;
    Ok(output.into())
}

/// Discard unstaged changes. Tracked files are restored, untracked files are deleted.
#[tauri::command]
pub async fn discard_files(
    state: State<'_, AppState>,
    path: String,
    tracked: Vec<String>,
    untracked: Vec<String>,
) -> Result<CommandResult, TwigError> {
    let repo_path = state.repo_path(&path)?;

    if !tracked.is_empty() {
        let refs: Vec<&str> = tracked.iter().map(|s| s.as_str()).collect();
        let output = writer::restore_files(&repo_path, &refs).await?;
        if !output.success {
            return Ok(output.into());
        }
    }

    if !untracked.is_empty() {
        let refs: Vec<&str> = untracked.iter().map(|s| s.as_str()).collect();
        let output = writer::clean_files(&repo_path, &refs).await?;
        if !output.success {
            return Ok(output.into());
        }
    }

    Ok(CommandResult {
        success: true,
        message: String::new(),
    })
}

/// Result of [`pull`].
#[derive(Debug, Serialize)]
pub struct PullResult {
    #[serde(flatten)]
    pub result: CommandResult,
    /// The pull worked, but the auto-stashed local changes could not be put
    /// back cleanly and are still in the stash.
    pub stash_conflict: bool,
}

/// Pull from the branch's upstream (or `remote`/`branch`), auto-stashing
/// uncommitted changes if present.
#[tauri::command]
pub async fn pull(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    remote: Option<String>,
    branch: Option<String>,
) -> Result<PullResult, TwigError> {
    let repo_path = state.repo_path(&path)?;

    // Git refuses to pull mid-merge, but the auto-stash would run first and
    // end the merge: the next commit would silently lose its second parent.
    let kind = state
        .read_repo(&path, |repo| Ok(crate::git::conflicts::read_operation_state(repo)?.kind))
        .await?;
    if kind != "none" && kind != "bisect" {
        return Ok(PullResult { result: super::history::busy(&kind), stash_conflict: false });
    }

    let out = crate::hosting::net_auth::with_network_auth(
        &app,
        &repo_path,
        writer::pull_autostash(&repo_path, remote.as_deref(), branch.as_deref()),
    )
    .await?;
    Ok(pull_result(out))
}

fn pull_result(out: writer::PullOutcome) -> PullResult {
    let success = out.output.success;
    let message = match (success, &out.restore_error) {
        (true, None) if out.restored => {
            format!("Pulled successfully (local changes auto-stashed and restored)\n{}", out.output.stdout)
        }
        (true, None) => format!("Pulled successfully\n{}", out.output.stdout),
        (true, Some(e)) => format!(
            "Pulled successfully, but conflicts when restoring local changes.\nYour changes are saved in the stash.\n{e}"
        ),
        (false, None) => out.output.failure_message(),
        (false, Some(e)) => format!(
            "Pull failed: {}\nAlso failed to restore stashed changes: {e}\nYour changes are still in the stash.",
            out.output.failure_message()
        ),
    };
    PullResult {
        stash_conflict: success && out.restore_error.is_some(),
        result: CommandResult { success, message },
    }
}
