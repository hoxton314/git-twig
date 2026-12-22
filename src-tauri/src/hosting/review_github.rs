//! Reviews on GitHub. Threads (resolved state, replies) only exist in the
//! GraphQL API; submitting goes through REST, which explains what's wrong.

use reqwest::Client;
use serde_json::{json, Value};

use super::config::GitHubEndpoint;
use super::github_api::{graphql_errors, opt_s, s};
use super::review::{LineComment, PrComment, PrConversation, PrReview, PrThread, ReviewEvent, ReviewSubmission, MAX_PAGES};
use crate::error::TwigError;
use crate::github::{auth_headers, check_response};

const CONVERSATION_QUERY: &str = r#"
query($owner: String!, $name: String!, $number: Int!,
      $wantComments: Boolean!, $wantReviews: Boolean!, $wantThreads: Boolean!,
      $comments: String, $reviews: String, $threads: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      viewerDidAuthor
      comments(first: 100, after: $comments) @include(if: $wantComments) {
        pageInfo { hasNextPage endCursor }
        nodes { id author { login } body createdAt }
      }
      reviews(first: 100, after: $reviews) @include(if: $wantReviews) {
        pageInfo { hasNextPage endCursor }
        nodes { id author { login } state body submittedAt }
      }
      reviewThreads(first: 50, after: $threads) @include(if: $wantThreads) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id path line diffSide isResolved isOutdated subjectType
          viewerCanReply viewerCanResolve viewerCanUnresolve
          comments(first: 100) {
            pageInfo { hasNextPage }
            nodes { id author { login } body createdAt state diffHunk }
          }
        }
      }
    }
  }
}"#;

/// One pull request and how to reach it.
pub struct GitHubPr<'a> {
    pub client: &'a Client,
    pub ep: &'a GitHubEndpoint,
    pub token: &'a str,
    pub owner: &'a str,
    pub repo: &'a str,
    pub number: u64,
}

fn flag(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn nodes(conn: &Value) -> impl Iterator<Item = &Value> {
    conn.get("nodes").and_then(Value::as_array).into_iter().flatten().filter(|n| !n.is_null())
}

fn author(v: &Value) -> String {
    // Deleted accounts come back as `author: null`.
    opt_s(v, "/author/login").unwrap_or_else(|| "ghost".into())
}

fn map_comment(v: &Value) -> PrComment {
    PrComment {
        id: s(v, "/id"),
        author: author(v),
        body: s(v, "/body"),
        created_at: s(v, "/createdAt"),
    }
}

fn map_thread(v: &Value) -> Option<PrThread> {
    let conn = v.get("comments")?;
    // The user's own unsubmitted comments are listed too.
    let comments: Vec<&Value> = nodes(conn).filter(|c| s(c, "/state") != "PENDING").collect();
    let first = comments.first()?;
    let resolved = flag(v, "isResolved");
    let whole_file = s(v, "/subjectType") == "FILE";
    let line = v.get("line").and_then(Value::as_u64).map(|n| n as u32);
    Some(PrThread {
        id: s(v, "/id"),
        path: opt_s(v, "/path"),
        side: if s(v, "/diffSide") == "LEFT" { "old" } else { "new" }.into(),
        line: if whole_file { None } else { line },
        outdated: flag(v, "isOutdated") || (line.is_none() && !whole_file),
        resolved,
        can_resolve: flag(v, if resolved { "viewerCanUnresolve" } else { "viewerCanResolve" }),
        can_reply: flag(v, "viewerCanReply"),
        diff_hunk: opt_s(first, "/diffHunk").filter(|h| !h.is_empty()),
        comments: comments.into_iter().map(map_comment).collect(),
    })
}

/// Add a page to `out`.
fn add_page(out: &mut PrConversation, pr: &Value) {
    out.viewer_is_author = flag(pr, "viewerDidAuthor");
    if let Some(conn) = pr.get("comments") {
        out.comments.extend(nodes(conn).map(map_comment));
    }
    for r in pr.get("reviews").into_iter().flat_map(nodes) {
        let state = match s(r, "/state").as_str() {
            "APPROVED" => "approved",
            "CHANGES_REQUESTED" => "changes_requested",
            "DISMISSED" => "dismissed",
            "PENDING" => {
                out.has_pending_review = true;
                continue;
            }
            _ => "commented",
        };
        // Every line comment comes with such an empty review.
        if state == "commented" && s(r, "/body").trim().is_empty() {
            continue;
        }
        out.reviews.push(PrReview {
            id: s(r, "/id"),
            author: author(r),
            state: state.into(),
            body: s(r, "/body"),
            submitted_at: s(r, "/submittedAt"),
        });
    }
    for t in pr.get("reviewThreads").into_iter().flat_map(nodes) {
        out.truncated |= t.pointer("/comments/pageInfo/hasNextPage").and_then(Value::as_bool).unwrap_or(false);
        out.threads.extend(map_thread(t));
    }
}

fn next_cursor(pr: &Value, conn: &str) -> Option<String> {
    let info = pr.get(conn)?.get("pageInfo")?;
    if flag(info, "hasNextPage") {
        opt_s(info, "/endCursor")
    } else {
        None
    }
}

fn line_comment(c: &LineComment) -> Value {
    let (side, line) = match c.anchor() {
        Some(("old", n)) => ("LEFT", n),
        Some((_, n)) => ("RIGHT", n),
        None => ("RIGHT", 0),
    };
    json!({ "path": c.path, "line": line, "side": side, "body": c.body })
}

impl GitHubPr<'_> {
    async fn graphql(&self, query: &str, variables: Value) -> Result<Value, TwigError> {
        let resp = auth_headers(self.client.post(&self.ep.graphql_url), self.token)
            .json(&json!({ "query": query, "variables": variables }))
            .send()
            .await?;
        let v: Value = check_response(resp).await?.json().await?;
        graphql_errors(&v)?;
        Ok(v)
    }

    async fn post(&self, path: &str, body: &Value) -> Result<(), TwigError> {
        let url = format!("{}/repos/{}/{}/{path}", self.ep.api_base, self.owner, self.repo);
        let resp = auth_headers(self.client.post(url), self.token).json(body).send().await?;
        check_response(resp).await?;
        Ok(())
    }

    pub async fn conversation(&self) -> Result<PrConversation, TwigError> {
        let mut out = PrConversation::default();
        let (mut comments, mut reviews, mut threads) = (None, None, None);
        let (mut want_comments, mut want_reviews, mut want_threads) = (true, true, true);
        for page in 1..=MAX_PAGES {
            let v = self
                .graphql(
                    CONVERSATION_QUERY,
                    json!({
                        "owner": self.owner, "name": self.repo, "number": self.number,
                        "wantComments": want_comments, "wantReviews": want_reviews, "wantThreads": want_threads,
                        "comments": comments, "reviews": reviews, "threads": threads,
                    }),
                )
                .await?;
            let pr = v
                .pointer("/data/repository/pullRequest")
                .filter(|p| !p.is_null())
                .ok_or_else(|| TwigError::GitHub("Pull request not found or not accessible".into()))?;
            add_page(&mut out, pr);
            comments = next_cursor(pr, "comments");
            reviews = next_cursor(pr, "reviews");
            threads = next_cursor(pr, "reviewThreads");
            (want_comments, want_reviews, want_threads) = (comments.is_some(), reviews.is_some(), threads.is_some());
            if !(want_comments || want_reviews || want_threads) {
                break;
            }
            out.truncated |= page == MAX_PAGES;
        }
        Ok(out)
    }

    pub async fn add_comment(&self, body: &str) -> Result<(), TwigError> {
        self.post(&format!("issues/{}/comments", self.number), &json!({ "body": body })).await
    }

    pub async fn reply(&self, thread_id: &str, body: &str) -> Result<(), TwigError> {
        let v = self
            .graphql(
                "mutation($id: ID!, $body: String!) { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $id, body: $body}) { comment { state } } }",
                json!({ "id": thread_id, "body": body }),
            )
            .await?;
        // With an unsubmitted review on the website, GitHub adds the reply to it.
        if s(&v, "/data/addPullRequestReviewThreadReply/comment/state") == "PENDING" {
            return Err(TwigError::GitHub(
                "The reply was added to your unfinished review. Others will see it once you submit that review on GitHub.".into(),
            ));
        }
        Ok(())
    }

    pub async fn set_resolved(&self, thread_id: &str, resolved: bool) -> Result<(), TwigError> {
        let query = if resolved {
            "mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { thread { id } } }"
        } else {
            "mutation($id: ID!) { unresolveReviewThread(input: {threadId: $id}) { thread { id } } }"
        };
        self.graphql(query, json!({ "id": thread_id })).await?;
        Ok(())
    }

    pub async fn submit(&self, review: &ReviewSubmission) -> Result<(), TwigError> {
        if let Some(c) = review.single_comment() {
            let mut body = line_comment(c);
            body["commit_id"] = json!(review.head_sha);
            return self.post(&format!("pulls/{}/comments", self.number), &body).await;
        }
        let mut body = json!({
            "commit_id": review.head_sha,
            "event": match review.event {
                ReviewEvent::Comment => "COMMENT",
                ReviewEvent::Approve => "APPROVE",
                ReviewEvent::RequestChanges => "REQUEST_CHANGES",
            },
            "comments": review.comments.iter().map(line_comment).collect::<Vec<_>>(),
        });
        if !review.body.trim().is_empty() {
            body["body"] = json!(review.body);
        }
        self.post(&format!("pulls/{}/reviews", self.number), &body).await
    }
}

#[cfg(test)]
mod tests {
    use super::super::review::tests::{line, submission};
    use super::super::test_server::{serve, TestServer};
    use super::*;

    fn endpoint(server: &TestServer) -> GitHubEndpoint {
        GitHubEndpoint::new("github.test", &format!("{}/api/v3", server.base))
    }

    macro_rules! pr {
        ($client:ident, $ep:ident) => {
            GitHubPr { client: &$client, ep: &$ep, token: "tok", owner: "o", repo: "r", number: 7 }
        };
    }

    #[tokio::test]
    async fn reads_every_page_of_the_conversation() {
        let server = serve(|req| {
            let vars = &req.body["variables"];
            let who = json!({ "login": "ann" });
            let last = json!({ "hasNextPage": false, "endCursor": null });
            let thread = |id: &str, state: &str| {
                json!({ "id": id, "path": "a.rs", "line": 4, "diffSide": "LEFT", "isResolved": true, "isOutdated": false,
                    "subjectType": "LINE", "viewerCanReply": true, "viewerCanResolve": false, "viewerCanUnresolve": true,
                    "comments": { "pageInfo": last, "nodes": [
                        { "id": "c", "author": null, "body": "why?", "createdAt": "t", "state": state, "diffHunk": "@@ -1 +1 @@" }] } })
            };
            let pr = if vars["threads"].is_null() {
                json!({
                    "viewerDidAuthor": true,
                    "comments": { "pageInfo": last, "nodes": [{ "id": "1", "author": who, "body": "hi", "createdAt": "t" }] },
                    "reviews": { "pageInfo": last, "nodes": [
                        { "id": "2", "author": who, "state": "APPROVED", "body": "", "submittedAt": "t" },
                        { "id": "3", "author": who, "state": "COMMENTED", "body": "", "submittedAt": "t" },
                        { "id": "4", "author": who, "state": "PENDING", "body": "", "submittedAt": null }] },
                    "reviewThreads": { "pageInfo": { "hasNextPage": true, "endCursor": "next" }, "nodes": [thread("T1", "SUBMITTED")] },
                })
            } else {
                assert_eq!(vars["wantComments"], false);
                assert_eq!(vars["wantReviews"], false);
                json!({ "viewerDidAuthor": true, "reviewThreads": { "pageInfo": last, "nodes": [thread("T2", "SUBMITTED"), thread("T3", "PENDING")] } })
            };
            (200, "", json!({ "data": { "repository": { "pullRequest": pr } } }))
        })
        .await;
        let (client, ep) = (Client::new(), endpoint(&server));
        let c = pr!(client, ep).conversation().await.unwrap();
        assert_eq!(server.requests().len(), 2);
        assert!(server.requests()[0].headers.contains("authorization: bearer tok"));
        assert_eq!(c.comments.len(), 1);
        assert_eq!(c.reviews.iter().map(|r| r.state.as_str()).collect::<Vec<_>>(), ["approved"]);
        assert!(c.viewer_is_author && c.has_pending_review && !c.truncated);
        assert_eq!(c.threads.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["T1", "T2"]);
        let t = &c.threads[0];
        assert_eq!((t.side.as_str(), t.line, t.resolved, t.can_resolve), ("old", Some(4), true, true));
        assert_eq!(t.comments[0].author, "ghost");
    }

    #[test]
    fn a_thread_without_a_line_is_outdated_unless_on_the_file() {
        let thread = |subject: &str| {
            map_thread(&json!({ "id": "T", "path": "a", "line": null, "subjectType": subject,
                "comments": { "nodes": [{ "id": "c", "body": "b" }] } }))
            .unwrap()
        };
        assert!(thread("LINE").outdated);
        assert!(!thread("FILE").outdated);
    }

    #[tokio::test]
    async fn submits_reviews_and_single_comments() {
        let server = serve(|_| (200, "", json!({}))).await;
        let (client, ep) = (Client::new(), endpoint(&server));
        let pr = pr!(client, ep);
        let comments = vec![line("a.rs", Some(3), None, "gone"), line("a.rs", Some(4), Some(5), "ctx")];
        pr.submit(&submission(ReviewEvent::RequestChanges, "fix", comments)).await.unwrap();
        assert_eq!(
            server.body_of("POST /api/v3/repos/o/r/pulls/7/reviews"),
            json!({ "commit_id": "abc123", "event": "REQUEST_CHANGES", "body": "fix", "comments": [
                { "path": "a.rs", "line": 3, "side": "LEFT", "body": "gone" },
                { "path": "a.rs", "line": 5, "side": "RIGHT", "body": "ctx" }] })
        );
        pr.submit(&submission(ReviewEvent::Comment, "", vec![line("a.rs", None, Some(1), "one")])).await.unwrap();
        assert_eq!(server.body_of("POST /api/v3/repos/o/r/pulls/7/comments")["commit_id"], "abc123");
        pr.add_comment("hello").await.unwrap();
        assert_eq!(server.body_of("POST /api/v3/repos/o/r/issues/7/comments"), json!({ "body": "hello" }));
    }

    #[tokio::test]
    async fn a_reply_that_stays_hidden_is_reported() {
        for (state, ok) in [("SUBMITTED", true), ("PENDING", false)] {
            let server = serve(move |_| (200, "", json!({ "data": { "addPullRequestReviewThreadReply": { "comment": { "state": state } } } }))).await;
            let (client, ep) = (Client::new(), endpoint(&server));
            assert_eq!(pr!(client, ep).reply("T", "yes").await.is_ok(), ok);
            assert_eq!(server.requests()[0].body["variables"], json!({ "id": "T", "body": "yes" }));
        }
    }

    #[tokio::test]
    async fn graphql_errors_are_reported() {
        let server = serve(|_| (200, "", json!({ "data": null, "errors": [{ "message": "no access" }] }))).await;
        let (client, ep) = (Client::new(), endpoint(&server));
        let err = pr!(client, ep).set_resolved("T", true).await.unwrap_err();
        assert!(err.to_string().contains("no access"));
    }
}
