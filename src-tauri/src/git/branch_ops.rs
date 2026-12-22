//! Branch-list operations: upstream tracking, fast-forwarding a branch that is
//! not checked out, pushing a specific branch, rebasing, comparing two refs.
//! Writes go through the git CLI; the comparison is a git2 read.
use std::path::Path;

use git2::Repository;
use serde::Serialize;

use super::writer::{run_git, safe_ref, GitOutput};
use crate::error::TwigError;

/// Read a single git config value (`None` if unset).
async fn config_get(repo_path: &Path, key: &str) -> Result<Option<String>, TwigError> {
    let out = run_git(repo_path, &["config", "--get", key]).await?;
    let value = out.stdout.trim().to_string();
    Ok(if out.success && !value.is_empty() { Some(value) } else { None })
}

/// `(remote, merge_ref)` of a local branch's upstream, if configured.
async fn upstream_of(repo_path: &Path, branch: &str) -> Result<Option<(String, String)>, TwigError> {
    let remote = config_get(repo_path, &format!("branch.{branch}.remote")).await?;
    let merge = config_get(repo_path, &format!("branch.{branch}.merge")).await?;
    Ok(remote.zip(merge))
}

/// Short name of the checked-out branch, or `None` when detached/unborn.
async fn current_branch(repo_path: &Path) -> Result<Option<String>, TwigError> {
    let out = run_git(repo_path, &["symbolic-ref", "--quiet", "--short", "HEAD"]).await?;
    let name = out.stdout.trim().to_string();
    Ok(if out.success && !name.is_empty() { Some(name) } else { None })
}

fn failed(message: String) -> GitOutput {
    GitOutput { success: false, stdout: String::new(), stderr: message }
}

pub async fn set_upstream(
    repo_path: &Path,
    branch: &str,
    upstream: &str,
) -> Result<GitOutput, TwigError> {
    safe_ref(branch)?;
    safe_ref(upstream)?;
    run_git(repo_path, &["branch", "--set-upstream-to", upstream, branch]).await
}

pub async fn unset_upstream(repo_path: &Path, branch: &str) -> Result<GitOutput, TwigError> {
    safe_ref(branch)?;
    run_git(repo_path, &["branch", "--unset-upstream", branch]).await
}

/// Fast-forward a local branch that is *not* checked out to its upstream
/// (`git fetch <remote> <merge>:refs/heads/<branch>`). Without a leading `+`
/// the refspec only allows fast-forwards, and git refuses to update a branch
/// checked out in any worktree, so this can never lose commits.
pub async fn fast_forward_branch(repo_path: &Path, branch: &str) -> Result<GitOutput, TwigError> {
    safe_ref(branch)?;
    if current_branch(repo_path).await?.as_deref() == Some(branch) {
        return Ok(failed(format!(
            "'{branch}' is checked out; use Pull to update the current branch."
        )));
    }
    let Some((remote, merge)) = upstream_of(repo_path, branch).await? else {
        return Ok(failed(format!(
            "'{branch}' has no upstream branch. Set an upstream first."
        )));
    };
    safe_ref(&remote)?;
    safe_ref(&merge)?;
    if merge.contains(':') || remote.contains(':') {
        return Ok(failed(format!("unsupported upstream configuration for '{branch}'")));
    }
    let refspec = format!("{merge}:refs/heads/{branch}");
    run_git(repo_path, &["fetch", "--no-write-fetch-head", "--", &remote, &refspec]).await
}

/// Push a local branch. With an upstream, push to it (even if its name
/// differs); without one, push to `remote` (or `origin`) and set upstream.
pub async fn push_local_branch(
    repo_path: &Path,
    branch: &str,
    remote: Option<&str>,
) -> Result<GitOutput, TwigError> {
    safe_ref(branch)?;
    let local = format!("refs/heads/{branch}");
    if !super::writer::rev_exists(repo_path, &local).await? {
        return Ok(failed(format!("'{branch}' is not a local branch")));
    }

    if remote.is_none() {
        if let Some((up_remote, merge)) = upstream_of(repo_path, branch).await? {
            // `.` means the upstream is another local branch; nothing to push.
            if up_remote != "." {
                safe_ref(&up_remote)?;
                safe_ref(&merge)?;
                let refspec = format!("{local}:{merge}");
                return run_git(repo_path, &["push", "--", &up_remote, &refspec]).await;
            }
        }
    }

    let remote = remote.unwrap_or("origin");
    safe_ref(remote)?;
    let refspec = format!("{local}:{local}");
    run_git(repo_path, &["push", "--set-upstream", "--", remote, &refspec]).await
}

/// Push the checked-out branch the way the Push button means it: under its own
/// name, to the remote git would use (`branch.<n>.pushRemote`,
/// `remote.pushDefault`, the upstream's remote, then `origin` or the only
/// remote). With `push.default=upstream` it goes to the upstream branch.
pub async fn push_current_branch(
    repo_path: &Path,
    branch: &str,
    set_upstream: bool,
) -> Result<GitOutput, TwigError> {
    safe_ref(branch)?;
    let upstream = upstream_of(repo_path, branch).await?.filter(|(r, _)| r != ".");
    let push_remote = match config_get(repo_path, &format!("branch.{branch}.pushRemote")).await? {
        Some(r) => Some(r),
        None => config_get(repo_path, "remote.pushDefault").await?,
    };
    if let Some(r) = push_remote {
        // Triangular workflow: keep pulling from the upstream that is set.
        return super::writer::push_branch(repo_path, &r, branch, set_upstream && upstream.is_none()).await;
    }
    let Some((up_remote, _)) = upstream else {
        let remote = super::tags::resolve_remote(repo_path, None).await?;
        return super::writer::push_branch(repo_path, &remote, branch, set_upstream).await;
    };
    let mode = config_get(repo_path, "push.default").await?;
    if matches!(mode.as_deref(), Some("upstream" | "tracking")) {
        return push_local_branch(repo_path, branch, None).await;
    }
    super::writer::push_branch(repo_path, &up_remote, branch, set_upstream).await
}

/// Whether a new branch `name` created from `start_point` should not track
/// it. Git's default makes `feature` created from `origin/main` track
/// `origin/main`, so a later push or pull of the branch would target `main`.
/// Only a same-named remote branch is worth tracking (git's own
/// `autoSetupMerge=simple`). An explicit `branch.autoSetupMerge` wins.
pub(crate) async fn starts_untracked(
    repo_path: &Path,
    name: &str,
    start_point: &str,
) -> Result<bool, TwigError> {
    if config_get(repo_path, "branch.autoSetupMerge").await?.is_some() {
        return Ok(false);
    }
    let out = run_git(repo_path, &["rev-parse", "--symbolic-full-name", "--verify", "--quiet", start_point]).await?;
    let full = out.stdout.trim();
    Ok(full.starts_with("refs/remotes/") && !full.ends_with(&format!("/{name}")))
}

/// Whether `branch` has commits that neither its upstream nor HEAD contains
/// (what makes `git branch -d` refuse to delete it).
pub async fn is_unmerged(repo_path: &Path, branch: &str) -> Result<bool, TwigError> {
    safe_ref(branch)?;
    let local = format!("refs/heads/{branch}");
    if !super::writer::rev_exists(repo_path, &local).await? {
        return Ok(false);
    }
    let upstream = format!("{branch}@{{upstream}}");
    let into = if super::writer::rev_exists(repo_path, &upstream).await? { upstream.as_str() } else { "HEAD" };
    let out = run_git(repo_path, &["merge-base", "--is-ancestor", &local, into]).await?;
    Ok(!out.success)
}

/// Rebase `branch` (or the current branch when `None`) onto `onto`.
/// On conflicts git stops mid-rebase; the conflict banner offers continue/abort.
pub async fn rebase_branch(
    repo_path: &Path,
    onto: &str,
    branch: Option<&str>,
) -> Result<GitOutput, TwigError> {
    safe_ref(onto)?;
    match branch {
        Some(b) => {
            safe_ref(b)?;
            run_git(repo_path, &["rebase", onto, b]).await
        }
        None => run_git(repo_path, &["rebase", onto]).await,
    }
}

/// Create a branch at `start_point` without switching to it (used for
/// "create branch from here" and to undo a branch deletion).
pub async fn create_branch_at(
    repo_path: &Path,
    name: &str,
    start_point: &str,
) -> Result<GitOutput, TwigError> {
    safe_ref(name)?;
    safe_ref(start_point)?;
    let mut args = vec!["branch"];
    if starts_untracked(repo_path, name, start_point).await? {
        args.push("--no-track");
    }
    args.extend([name, start_point]);
    run_git(repo_path, &args).await
}

/// Checkout `<remote>/<branch>` as local branch `<branch>` that tracks it.
/// Takes the remote and branch separately so remote names with `/` work.
/// An existing local branch with that name is checked out instead.
pub async fn checkout_remote_tracking(
    repo_path: &Path,
    remote: &str,
    branch: &str,
) -> Result<GitOutput, TwigError> {
    safe_ref(remote)?;
    safe_ref(branch)?;
    if branch == "HEAD" {
        return Ok(failed("cannot checkout the symbolic HEAD of a remote".to_string()));
    }
    let local_ref = format!("refs/heads/{branch}");
    if super::writer::rev_exists(repo_path, &local_ref).await? {
        return run_git(repo_path, &["checkout", branch, "--"]).await;
    }
    let remote_ref = format!("refs/remotes/{remote}/{branch}");
    run_git(repo_path, &["checkout", "-b", branch, "--track", &remote_ref, "--"]).await
}

// ── Compare ───────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct ComparedCommit {
    pub oid: String,
    pub short_oid: String,
    pub summary: String,
    pub author_name: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BranchComparison {
    pub base: String,
    pub other: String,
    /// Commits reachable from `other` but not from `base` (newest first).
    pub ahead: Vec<ComparedCommit>,
    /// Commits reachable from `base` but not from `other` (newest first).
    pub behind: Vec<ComparedCommit>,
    pub ahead_count: usize,
    pub behind_count: usize,
}

fn commits_between(
    repo: &Repository,
    include: git2::Oid,
    exclude: git2::Oid,
    limit: usize,
) -> Result<(Vec<ComparedCommit>, usize), TwigError> {
    let mut walk = repo.revwalk()?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)?;
    walk.push(include)?;
    walk.hide(exclude)?;
    let mut list = Vec::new();
    let mut count = 0;
    for oid in walk {
        let oid = oid?;
        count += 1;
        if list.len() < limit {
            let commit = repo.find_commit(oid)?;
            let full = oid.to_string();
            list.push(ComparedCommit {
                short_oid: full.chars().take(7).collect(),
                oid: full,
                summary: crate::git::graph::commit_summary(&commit),
                author_name: crate::git::graph::commit_author_name(&commit),
                timestamp: commit.time().seconds(),
            });
        }
    }
    Ok((list, count))
}

/// Compare two revisions (branch names, `HEAD`, SHAs).
pub fn compare_refs(
    repo: &Repository,
    base: &str,
    other: &str,
    limit: usize,
) -> Result<BranchComparison, TwigError> {
    let base_oid = repo.revparse_single(base)?.peel_to_commit()?.id();
    let other_oid = repo.revparse_single(other)?.peel_to_commit()?.id();
    let (ahead, ahead_count) = commits_between(repo, other_oid, base_oid, limit)?;
    let (behind, behind_count) = commits_between(repo, base_oid, other_oid, limit)?;
    Ok(BranchComparison {
        base: base.to_string(),
        other: other.to_string(),
        ahead,
        behind,
        ahead_count,
        behind_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    async fn git_ok(dir: &Path, args: &[&str]) -> String {
        let mut full = vec!["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];
        full.extend_from_slice(args);
        let out = run_git(dir, &full).await.unwrap();
        assert!(out.success, "git {args:?}: {}", out.stderr);
        out.stdout.trim().to_string()
    }

    async fn commit_file(dir: &Path, file: &str, msg: &str) {
        std::fs::write(dir.join(file), msg).unwrap();
        git_ok(dir, &["add", "--", file]).await;
        git_ok(dir, &["commit", "-q", "-m", msg]).await;
    }

    async fn temp_repo(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("twig-branchops-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        git_ok(&dir, &["init", "-q", "-b", "main"]).await;
        // Rebase creates commits through plain `run_git`, so identity must
        // come from the repo config rather than `-c` flags.
        git_ok(&dir, &["config", "user.name", "t"]).await;
        git_ok(&dir, &["config", "user.email", "t@t"]).await;
        git_ok(&dir, &["config", "commit.gpgsign", "false"]).await;
        commit_file(&dir, "a.txt", "c1").await;
        dir
    }

    #[tokio::test]
    async fn upstream_fast_forward_and_push() {
        let up = temp_repo("ff-up").await;
        git_ok(&up, &["branch", "feature/x"]).await;
        let dir = std::env::temp_dir().join(format!("twig-branchops-ff-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        git_ok(
            std::env::temp_dir().as_path(),
            &["clone", "-q", "-o", "team/up", up.to_str().unwrap(), dir.to_str().unwrap()],
        )
        .await;

        // Remote with a slash in its name: checkout a tracking branch.
        let out = checkout_remote_tracking(&dir, "team/up", "feature/x").await.unwrap();
        assert!(out.success, "{}", out.stderr);
        assert_eq!(
            config_get(&dir, "branch.feature/x.remote").await.unwrap().as_deref(),
            Some("team/up")
        );
        git_ok(&dir, &["checkout", "-q", "main"]).await;

        // Upstream advances; fast-forward the non-checked-out branch.
        git_ok(&up, &["checkout", "-q", "feature/x"]).await;
        commit_file(&up, "b.txt", "c2").await;
        git_ok(&up, &["checkout", "-q", "main"]).await;
        let out = fast_forward_branch(&dir, "feature/x").await.unwrap();
        assert!(out.success, "{}", out.stderr);
        let local = git_ok(&dir, &["rev-parse", "feature/x"]).await;
        let remote = git_ok(&up, &["rev-parse", "feature/x"]).await;
        assert_eq!(local, remote);

        // Refuses the checked-out branch.
        let out = fast_forward_branch(&dir, "main").await.unwrap();
        assert!(!out.success);

        // Unset / set upstream.
        let out = unset_upstream(&dir, "feature/x").await.unwrap();
        assert!(out.success, "{}", out.stderr);
        assert!(upstream_of(&dir, "feature/x").await.unwrap().is_none());
        let out = fast_forward_branch(&dir, "feature/x").await.unwrap();
        assert!(!out.success);
        let out = set_upstream(&dir, "feature/x", "team/up/feature/x").await.unwrap();
        assert!(out.success, "{}", out.stderr);
        assert!(upstream_of(&dir, "feature/x").await.unwrap().is_some());

        // Push a new branch without upstream sets it.
        git_ok(&dir, &["branch", "topic"]).await;
        let out = push_local_branch(&dir, "topic", Some("team/up")).await.unwrap();
        assert!(out.success, "{}", out.stderr);
        assert!(upstream_of(&dir, "topic").await.unwrap().is_some());
        assert!(super::super::writer::rev_exists(&up, "refs/heads/topic").await.unwrap());

        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&up);
    }

    #[tokio::test]
    async fn rebase_compare_and_restore() {
        let dir = temp_repo("rebase").await;
        git_ok(&dir, &["checkout", "-q", "-b", "feature"]).await;
        commit_file(&dir, "f.txt", "feature work").await;
        git_ok(&dir, &["checkout", "-q", "main"]).await;
        commit_file(&dir, "m.txt", "main work").await;

        {
            let repo = Repository::open(&dir).unwrap();
            let cmp = compare_refs(&repo, "main", "feature", 100).unwrap();
            assert_eq!(cmp.ahead_count, 1);
            assert_eq!(cmp.behind_count, 1);
            assert_eq!(cmp.ahead[0].summary, "feature work");
        }

        let out = rebase_branch(&dir, "main", Some("feature")).await.unwrap();
        assert!(out.success, "{}", out.stderr);
        {
            let repo = Repository::open(&dir).unwrap();
            let cmp = compare_refs(&repo, "main", "feature", 100).unwrap();
            assert_eq!(cmp.behind_count, 0);
        }

        // Delete and restore at the old SHA.
        let sha = git_ok(&dir, &["rev-parse", "feature"]).await;
        git_ok(&dir, &["checkout", "-q", "main"]).await;
        git_ok(&dir, &["branch", "-D", "feature"]).await;
        let out = create_branch_at(&dir, "feature", &sha).await.unwrap();
        assert!(out.success, "{}", out.stderr);
        assert_eq!(git_ok(&dir, &["rev-parse", "feature"]).await, sha);
        assert!(create_branch_at(&dir, "-x", &sha).await.is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A repo with bare remotes of the given names.
    async fn with_remotes(name: &str, remotes: &[&str]) -> (PathBuf, Vec<PathBuf>) {
        let dir = temp_repo(name).await;
        let mut bares = Vec::new();
        for r in remotes {
            let bare = std::env::temp_dir().join(format!("twig-branchops-{name}-{r}-{}.git", std::process::id()));
            let _ = std::fs::remove_dir_all(&bare);
            git_ok(&dir, &["init", "-q", "--bare", bare.to_str().unwrap()]).await;
            git_ok(&dir, &["remote", "add", r, bare.to_str().unwrap()]).await;
            bares.push(bare);
        }
        (dir, bares)
    }

    async fn has_branch(bare: &Path, branch: &str) -> bool {
        run_git(bare, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).await.unwrap().success
    }

    #[tokio::test]
    async fn push_current_branch_picks_the_remote_like_git() {
        let (dir, bares) = with_remotes("pushcur", &["origin", "fork"]).await;
        let (origin, fork) = (&bares[0], &bares[1]);

        // No upstream: origin, and it becomes the upstream.
        assert!(push_current_branch(&dir, "main", true).await.unwrap().success);
        assert!(has_branch(origin, "main").await);
        assert_eq!(upstream_of(&dir, "main").await.unwrap().unwrap().0, "origin");

        // Tracks another remote: pushed there, upstream left alone.
        git_ok(&dir, &["checkout", "-q", "-b", "topic"]).await;
        git_ok(&dir, &["push", "-q", "-u", "fork", "topic"]).await;
        commit_file(&dir, "b.txt", "c2").await;
        assert!(push_current_branch(&dir, "topic", true).await.unwrap().success);
        assert!(!has_branch(origin, "topic").await);
        assert_eq!(
            git_ok(fork, &["rev-parse", "refs/heads/topic"]).await,
            git_ok(&dir, &["rev-parse", "HEAD"]).await
        );
        assert_eq!(upstream_of(&dir, "topic").await.unwrap().unwrap().0, "fork");

        // Tracks a differently named branch: never pushed into that branch.
        let main_before = git_ok(origin, &["rev-parse", "refs/heads/main"]).await;
        git_ok(&dir, &["checkout", "-q", "-b", "feat", "--track", "origin/main"]).await;
        commit_file(&dir, "c.txt", "c3").await;
        assert!(push_current_branch(&dir, "feat", true).await.unwrap().success);
        assert_eq!(git_ok(origin, &["rev-parse", "refs/heads/main"]).await, main_before);
        assert!(has_branch(origin, "feat").await);

        // remote.pushDefault wins and keeps the pull upstream.
        git_ok(&dir, &["config", "remote.pushDefault", "fork"]).await;
        assert!(push_current_branch(&dir, "main", true).await.unwrap().success);
        assert!(has_branch(fork, "main").await);
        assert_eq!(upstream_of(&dir, "main").await.unwrap().unwrap().0, "origin");
        for d in bares.iter().chain([&dir]) {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    #[tokio::test]
    async fn new_branches_only_track_a_same_named_remote_branch() {
        let (dir, bares) = with_remotes("track", &["origin"]).await;
        git_ok(&dir, &["push", "-q", "origin", "main", "main:refs/heads/team/topic"]).await;

        assert!(create_branch_at(&dir, "feature", "origin/main").await.unwrap().success);
        assert!(upstream_of(&dir, "feature").await.unwrap().is_none());
        let out = super::super::writer::create_branch(&dir, "feature2", Some("origin/main")).await.unwrap();
        assert!(out.success, "{}", out.stderr);
        assert!(upstream_of(&dir, "feature2").await.unwrap().is_none());

        assert!(create_branch_at(&dir, "team/topic", "origin/team/topic").await.unwrap().success);
        assert!(upstream_of(&dir, "team/topic").await.unwrap().is_some());

        // An explicit setting is respected.
        git_ok(&dir, &["config", "branch.autoSetupMerge", "true"]).await;
        assert!(create_branch_at(&dir, "feature3", "origin/main").await.unwrap().success);
        assert!(upstream_of(&dir, "feature3").await.unwrap().is_some());
        for d in bares.iter().chain([&dir]) {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    #[tokio::test]
    async fn unmerged_matches_git_branch_d() {
        let dir = temp_repo("unmerged").await;
        git_ok(&dir, &["branch", "same"]).await;
        git_ok(&dir, &["checkout", "-q", "-b", "ahead"]).await;
        commit_file(&dir, "b.txt", "c2").await;
        git_ok(&dir, &["checkout", "-q", "main"]).await;
        assert!(!is_unmerged(&dir, "same").await.unwrap());
        assert!(is_unmerged(&dir, "ahead").await.unwrap());
        assert!(!super::super::writer::delete_branch(&dir, "ahead", false).await.unwrap().success);
        assert!(!is_unmerged(&dir, "missing").await.unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
