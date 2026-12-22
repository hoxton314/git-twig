//! Reviews on Gitea and Forgejo. Their API has no threads: like on the
//! website, comments on the same line form one.

use serde_json::{json, Value};

use super::gitea::{opt_s, s, Gitea, NAME};
use super::http::check;
use super::review::{LineComment, PrComment, PrConversation, PrReview, PrThread, ReviewEvent, ReviewSubmission, MAX_PAGES};
use crate::error::TwigError;

const PAGE: usize = 50;

fn num(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}

fn map_comment(v: &Value) -> PrComment {
    PrComment {
        id: num(v, "id").to_string(),
        author: opt_s(v, "/user/login").unwrap_or_else(|| "ghost".into()),
        body: s(v, "/body"),
        created_at: s(v, "/created_at"),
    }
}

/// What it takes to reply: the first comment and the line it is on.
#[derive(Debug, PartialEq)]
struct ThreadId {
    comment: u64,
    side: String,
    line: u32,
    path: String,
}

impl ThreadId {
    fn encode(&self) -> String {
        format!("{}|{}|{}|{}", self.comment, self.side, self.line, self.path)
    }

    fn decode(id: &str) -> Result<Self, TwigError> {
        let mut parts = id.splitn(4, '|');
        let mut next = || parts.next().ok_or_else(|| TwigError::InvalidArgument(format!("bad thread id '{id}'")));
        let (comment, side, line, path) = (next()?, next()?, next()?, next()?);
        match (comment.parse(), line.parse()) {
            (Ok(comment), Ok(line)) => Ok(Self { comment, side: side.into(), line, path: path.into() }),
            _ => Err(TwigError::InvalidArgument(format!("bad thread id '{id}'"))),
        }
    }
}

/// Group line comments (oldest first) into threads.
fn group_threads(mut comments: Vec<Value>, can_resolve: bool) -> Vec<PrThread> {
    comments.sort_by_key(|c| num(c, "id"));
    let mut threads: Vec<PrThread> = Vec::new();
    for c in &comments {
        let (side, line) = match num(c, "position") {
            0 => ("old", num(c, "original_position") as u32),
            n => ("new", n as u32),
        };
        let path = s(c, "/path");
        let resolved = c.get("resolver").is_some_and(|r| !r.is_null());
        let existing = threads
            .iter_mut()
            .find(|t| t.side == side && t.line.unwrap_or(0) == line && t.path.as_deref() == Some(&path));
        match existing {
            // The website keeps the resolved state on the first comment.
            Some(t) => t.comments.push(map_comment(c)),
            None => threads.push(PrThread {
                id: ThreadId { comment: num(c, "id"), side: side.into(), line, path: path.clone() }.encode(),
                path: Some(path),
                side: side.into(),
                line: (line > 0).then_some(line),
                outdated: false,
                resolved,
                can_resolve,
                can_reply: true,
                diff_hunk: opt_s(c, "/diff_hunk"),
                comments: vec![map_comment(c)],
            }),
        }
    }
    threads
}

fn line_comment(side: &str, line: u32, path: &str, body: &str) -> Value {
    let (old, new) = if side == "old" { (line, 0) } else { (0, line) };
    json!({ "path": path, "body": body, "old_position": old, "new_position": new })
}

fn new_comment(c: &LineComment) -> Value {
    let (side, line) = c.anchor().unwrap_or(("new", 0));
    line_comment(side, line, &c.path, &c.body)
}

impl Gitea<'_> {
    async fn get_value(&self, path: &str) -> Result<Value, TwigError> {
        Ok(self.get(path).await?.json().await?)
    }

    async fn post(&self, path: &str, body: &Value) -> Result<reqwest::Response, TwigError> {
        Ok(self.auth(self.client.post(self.api(path))).json(body).send().await?)
    }

    /// All reviews, and whether there are more than could be loaded.
    async fn reviews(&self, pr: &str) -> Result<(Vec<Value>, bool), TwigError> {
        let mut all = Vec::new();
        for page in 1..=MAX_PAGES {
            let v: Vec<Value> = self.get(&format!("{pr}/reviews?page={page}&limit={PAGE}")).await?.json().await?;
            // A server may cap pages below what was asked for.
            let done = v.is_empty();
            all.extend(v);
            if done {
                return Ok((all, false));
            }
        }
        Ok((all, true))
    }

    pub async fn conversation(&self, owner: &str, repo: &str, number: u64) -> Result<PrConversation, TwigError> {
        let base = Self::repo_path(owner, repo);
        let pr = format!("{base}/pulls/{number}");
        let comments_path = format!("{base}/issues/{number}/comments");
        let (detail, comments, reviews, user, version) = tokio::join!(
            self.get_value(&pr),
            self.get_value(&comments_path),
            self.reviews(&pr),
            self.get_value("/user"),
            self.get_value("/version"),
        );
        let (reviews, truncated) = reviews?;
        let detail = detail?;
        let mut out = PrConversation {
            comments: comments?.as_array().into_iter().flatten().map(map_comment).collect(),
            // Only a hint for the UI: a token without the scope still reads.
            viewer_is_author: user.is_ok_and(|u| num(&u, "id") != 0 && num(&u, "id") == detail.pointer("/user/id").and_then(Value::as_u64).unwrap_or(0)),
            truncated,
            ..Default::default()
        };
        // Forgejo ("9.0.0+gitea-1.22.0") can't resolve through its API.
        let can_resolve = version.is_ok_and(|v| !s(&v, "/version").contains("gitea-"));
        let mut line_comments = Vec::new();
        for r in &reviews {
            let state = match s(r, "/state").as_str() {
                _ if r.get("dismissed").and_then(Value::as_bool).unwrap_or(false) => "dismissed",
                "APPROVED" => "approved",
                "REQUEST_CHANGES" => "changes_requested",
                "COMMENT" => "commented",
                "PENDING" => {
                    out.has_pending_review = true;
                    continue;
                }
                _ => continue, // REQUEST_REVIEW
            };
            if num(r, "comments_count") > 0 {
                let v = self.get_value(&format!("{pr}/reviews/{}/comments", num(r, "id"))).await?;
                line_comments.extend(v.as_array().cloned().unwrap_or_default());
            }
            if state == "commented" && s(r, "/body").trim().is_empty() {
                continue;
            }
            out.reviews.push(PrReview {
                id: num(r, "id").to_string(),
                author: opt_s(r, "/user/login").or_else(|| opt_s(r, "/team/name")).unwrap_or_else(|| "ghost".into()),
                state: state.into(),
                body: s(r, "/body"),
                submitted_at: s(r, "/submitted_at"),
            });
        }
        out.threads = group_threads(line_comments, can_resolve);
        Ok(out)
    }

    pub async fn add_comment(&self, owner: &str, repo: &str, number: u64, body: &str) -> Result<(), TwigError> {
        let path = format!("{}/issues/{number}/comments", Self::repo_path(owner, repo));
        check(NAME, self.post(&path, &json!({ "body": body })).await?).await?;
        Ok(())
    }

    /// Post a review, unless the user has an unsubmitted one on the website:
    /// Gitea would publish its comments as part of this one.
    async fn post_review(&self, pr: &str, review: &Value) -> Result<(), TwigError> {
        let (reviews, _) = self.reviews(pr).await?;
        if reviews.iter().any(|r| s(r, "/state") == "PENDING") {
            return Err(TwigError::Hosting(
                "You have an unfinished review on this pull request. Submit or cancel it on the website first: this would publish it too.".into(),
            ));
        }
        check(NAME, self.post(&format!("{pr}/reviews"), review).await?).await?;
        Ok(())
    }

    pub async fn reply(&self, owner: &str, repo: &str, number: u64, thread_id: &str, body: &str) -> Result<(), TwigError> {
        let thread = ThreadId::decode(thread_id)?;
        let pr = format!("{}/pulls/{number}", Self::repo_path(owner, repo));
        let resp = self.post(&format!("{pr}/comments/{}/replies", thread.comment), &json!({ "body": body })).await?;
        if !matches!(resp.status().as_u16(), 404 | 405) {
            check(NAME, resp).await?;
            return Ok(());
        }
        // Older servers and Forgejo: another comment on the same line joins the thread.
        let comment = line_comment(&thread.side, thread.line, &thread.path, body);
        self.post_review(&pr, &json!({ "event": "COMMENT", "body": "", "comments": [comment] })).await
    }

    pub async fn set_resolved(&self, owner: &str, repo: &str, thread_id: &str, resolved: bool) -> Result<(), TwigError> {
        let thread = ThreadId::decode(thread_id)?;
        let verb = if resolved { "resolve" } else { "unresolve" };
        let path = format!("{}/pulls/comments/{}/{verb}", Self::repo_path(owner, repo), thread.comment);
        let resp = self.post(&path, &Value::Null).await?;
        if matches!(resp.status().as_u16(), 404 | 405) {
            return Err(TwigError::Hosting("This server can't resolve conversations through its API; do it on the website.".into()));
        }
        check(NAME, resp).await?;
        Ok(())
    }

    pub async fn submit_review(&self, owner: &str, repo: &str, number: u64, review: &ReviewSubmission) -> Result<(), TwigError> {
        let pr = format!("{}/pulls/{number}", Self::repo_path(owner, repo));
        let body = json!({
            "event": match review.event {
                ReviewEvent::Comment => "COMMENT",
                ReviewEvent::Approve => "APPROVED",
                ReviewEvent::RequestChanges => "REQUEST_CHANGES",
            },
            "body": review.body,
            "commit_id": review.head_sha,
            "comments": review.comments.iter().map(new_comment).collect::<Vec<_>>(),
        });
        self.post_review(&pr, &body).await
    }
}

#[cfg(test)]
mod tests {
    use super::super::review::tests::{line, submission};
    use super::super::test_server::{serve, Request, TestServer};
    use super::*;

    const PR: &str = "/api/v1/repos/o/r/pulls/3";

    async fn gitea(version: &'static str, reviews: Value, replies: u16) -> TestServer {
        serve(move |req: &Request| {
            let route = req.route().replace(PR, "PR");
            let comment = |id: u64, position: u64, original: u64, resolver: Value| {
                json!({ "id": id, "body": format!("c{id}"), "path": "a.rs", "position": position, "original_position": original, "user": { "login": "ann" }, "resolver": resolver })
            };
            let (status, body) = match route.as_str() {
                "GET PR/reviews" if req.path.contains("page=1&") => (200, reviews.clone()),
                "GET PR/reviews" => (200, json!([])),
                "GET PR/reviews/1/comments" => (200, json!([comment(10, 4, 0, json!({ "login": "ann" })), comment(11, 0, 4, Value::Null)])),
                "GET PR/reviews/2/comments" => (200, json!([comment(12, 4, 0, Value::Null)])),
                "GET PR" => (200, json!({ "user": { "id": 9 } })),
                "GET /api/v1/user" => (200, json!({ "id": 9 })),
                "GET /api/v1/version" => (200, json!({ "version": version })),
                "GET /api/v1/repos/o/r/issues/3/comments" => (200, json!([{ "id": 1, "body": "hi", "user": { "login": "bob" } }])),
                "POST PR/comments/10/replies" => (replies, json!({ "message": "x" })),
                "POST /api/v1/repos/o/r/pulls/comments/10/resolve" => (404, Value::Null),
                _ => (200, json!({})),
            };
            (status, "", body)
        })
        .await
    }

    fn two_reviews() -> Value {
        json!([
            { "id": 1, "state": "APPROVED", "body": "", "comments_count": 2, "user": { "login": "ann" } },
            { "id": 2, "state": "COMMENT", "body": "", "comments_count": 1, "user": { "login": "ann" } },
            { "id": 3, "state": "REQUEST_REVIEW", "user": { "login": "cid" } },
        ])
    }

    #[tokio::test]
    async fn comments_on_a_line_form_a_thread() {
        let client = reqwest::Client::new();
        let server = gitea("1.24.0", two_reviews(), 200).await;
        let api = Gitea { client: &client, base: &server.base, token: "tok" };
        let c = api.conversation("o", "r", 3).await.unwrap();
        assert_eq!(c.comments.len(), 1);
        assert_eq!(c.reviews.len(), 1);
        assert!(c.viewer_is_author && !c.has_pending_review && !c.truncated);
        let got: Vec<_> = c.threads.iter().map(|t| (t.side.as_str(), t.line, t.resolved, t.comments.len())).collect();
        assert_eq!(got, [("new", Some(4), true, 2), ("old", Some(4), false, 1)]);
        assert!(c.threads[0].can_resolve);

        let server = gitea("9.0.0+gitea-1.22.0", two_reviews(), 200).await;
        let api = Gitea { client: &client, base: &server.base, token: "tok" };
        assert!(!api.conversation("o", "r", 3).await.unwrap().threads[0].can_resolve);
    }

    #[tokio::test]
    async fn replies_fall_back_to_a_comment_on_the_line() {
        let client = reqwest::Client::new();
        let id = "10|old|4|a|b.rs";
        let server = gitea("1.24.0", json!([]), 200).await;
        let api = Gitea { client: &client, base: &server.base, token: "tok" };
        api.reply("o", "r", 3, id, "yes").await.unwrap();
        assert_eq!(server.writes(), [format!("POST {PR}/comments/10/replies")]);

        let server = gitea("1.22.0", json!([]), 404).await;
        let api = Gitea { client: &client, base: &server.base, token: "tok" };
        api.reply("o", "r", 3, id, "yes").await.unwrap();
        assert_eq!(
            server.body_of(&format!("POST {PR}/reviews"))["comments"],
            json!([{ "path": "a|b.rs", "body": "yes", "old_position": 4, "new_position": 0 }])
        );
        assert!(api.set_resolved("o", "r", id, true).await.unwrap_err().to_string().contains("website"));
        assert!(api.set_resolved("o", "r", "junk", true).await.is_err());
    }

    #[tokio::test]
    async fn submits_reviews_but_not_over_a_pending_one() {
        let client = reqwest::Client::new();
        let server = gitea("1.24.0", json!([]), 200).await;
        let api = Gitea { client: &client, base: &server.base, token: "tok" };
        let review = submission(ReviewEvent::Approve, "good", vec![line("a.rs", Some(1), Some(2), "nit")]);
        api.submit_review("o", "r", 3, &review).await.unwrap();
        assert_eq!(
            server.body_of(&format!("POST {PR}/reviews")),
            json!({ "event": "APPROVED", "body": "good", "commit_id": "abc123",
                "comments": [{ "path": "a.rs", "body": "nit", "old_position": 0, "new_position": 2 }] })
        );

        let server = gitea("1.24.0", json!([{ "id": 4, "state": "PENDING" }]), 200).await;
        let api = Gitea { client: &client, base: &server.base, token: "tok" };
        assert!(api.submit_review("o", "r", 3, &review).await.is_err());
        assert!(server.writes().is_empty());
        assert!(api.conversation("o", "r", 3).await.unwrap().has_pending_review);
    }
}
