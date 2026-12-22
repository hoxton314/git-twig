//! Reviewing pull/merge requests: reading the conversation, commenting,
//! resolving threads and submitting reviews, on any hosting provider.

use tauri::State;

use super::hosting::{ctx, Ctx};
use crate::error::TwigError;
use crate::hosting::remote::ProviderKind;
use crate::hosting::review::{PrConversation, ReviewSubmission};
use crate::hosting::review_github::GitHubPr;
use crate::state::AppState;

fn github(c: &Ctx, number: u64) -> GitHubPr<'_> {
    GitHubPr {
        client: &c.client,
        ep: &c.cfg.github,
        token: &c.token,
        owner: &c.remote.owner,
        repo: &c.remote.repo,
        number,
    }
}

fn require_text(body: &str) -> Result<(), TwigError> {
    if body.trim().is_empty() {
        return Err(TwigError::InvalidArgument("the comment is empty".into()));
    }
    Ok(())
}

#[tauri::command]
pub async fn hosting_pr_conversation(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    remote_name: Option<String>,
    number: u64,
) -> Result<PrConversation, TwigError> {
    let c = ctx(&app, &state, &path, remote_name.as_deref()).await?;
    let r = &c.remote;
    match r.provider {
        ProviderKind::GitHub => github(&c, number).conversation().await,
        ProviderKind::GitLab => c.gitlab()?.conversation(&r.project_path, number).await,
        ProviderKind::Gitea => c.gitea()?.conversation(&r.owner, &r.repo, number).await,
    }
}

/// Comment on the request as a whole.
#[tauri::command]
pub async fn hosting_add_pr_comment(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    remote_name: Option<String>,
    number: u64,
    body: String,
) -> Result<(), TwigError> {
    require_text(&body)?;
    let c = ctx(&app, &state, &path, remote_name.as_deref()).await?;
    let r = &c.remote;
    match r.provider {
        ProviderKind::GitHub => github(&c, number).add_comment(&body).await,
        ProviderKind::GitLab => c.gitlab()?.add_comment(&r.project_path, number, &body).await,
        ProviderKind::Gitea => c.gitea()?.add_comment(&r.owner, &r.repo, number, &body).await,
    }
}

#[tauri::command]
pub async fn hosting_reply_pr_thread(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    remote_name: Option<String>,
    number: u64,
    thread_id: String,
    body: String,
) -> Result<(), TwigError> {
    require_text(&body)?;
    let c = ctx(&app, &state, &path, remote_name.as_deref()).await?;
    let r = &c.remote;
    match r.provider {
        ProviderKind::GitHub => github(&c, number).reply(&thread_id, &body).await,
        ProviderKind::GitLab => c.gitlab()?.reply(&r.project_path, number, &thread_id, &body).await,
        ProviderKind::Gitea => c.gitea()?.reply(&r.owner, &r.repo, number, &thread_id, &body).await,
    }
}

#[tauri::command]
pub async fn hosting_resolve_pr_thread(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    remote_name: Option<String>,
    number: u64,
    thread_id: String,
    resolved: bool,
) -> Result<(), TwigError> {
    let c = ctx(&app, &state, &path, remote_name.as_deref()).await?;
    let r = &c.remote;
    match r.provider {
        ProviderKind::GitHub => github(&c, number).set_resolved(&thread_id, resolved).await,
        ProviderKind::GitLab => c.gitlab()?.set_resolved(&r.project_path, number, &thread_id, resolved).await,
        ProviderKind::Gitea => c.gitea()?.set_resolved(&r.owner, &r.repo, &thread_id, resolved).await,
    }
}

/// Submit a review. Returns a note when part of it had no effect.
#[tauri::command]
pub async fn hosting_submit_pr_review(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    remote_name: Option<String>,
    number: u64,
    review: ReviewSubmission,
) -> Result<Option<String>, TwigError> {
    review.validate()?;
    let c = ctx(&app, &state, &path, remote_name.as_deref()).await?;
    let r = &c.remote;
    match r.provider {
        ProviderKind::GitHub => github(&c, number).submit(&review).await.map(|()| None),
        ProviderKind::GitLab => c.gitlab()?.submit_review(&r.project_path, number, &review).await,
        ProviderKind::Gitea => c.gitea()?.submit_review(&r.owner, &r.repo, number, &review).await.map(|()| None),
    }
}
