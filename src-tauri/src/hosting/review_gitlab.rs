//! Reviews on GitLab: discussions, draft notes and approvals.

use serde_json::{json, Value};

use super::gitlab::{next_page, opt_s, s, GitLab, NAME};
use super::http::{check, encode_segment};
use super::review::{LineComment, PrComment, PrConversation, PrReview, PrThread, ReviewEvent, ReviewSubmission, MAX_PAGES};
use crate::error::TwigError;

fn flag(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn map_note(n: &Value) -> PrComment {
    PrComment {
        id: n.get("id").map(Value::to_string).unwrap_or_default(),
        author: opt_s(n, "/author/username").unwrap_or_else(|| "ghost".into()),
        body: s(n, "/body"),
        created_at: s(n, "/created_at"),
    }
}

/// Approvals and change requests are only recorded as system notes.
fn review_state(system_note: &str) -> Option<&'static str> {
    match system_note.trim() {
        "approved this merge request" => Some("approved"),
        "unapproved this merge request" => Some("dismissed"),
        "requested changes" => Some("changes_requested"),
        _ => None,
    }
}

/// Add one discussion to `out`. `head` is the current head commit.
fn add_discussion(out: &mut PrConversation, d: &Value, head: &str) {
    let notes: Vec<&Value> = d.get("notes").and_then(Value::as_array).into_iter().flatten().collect();
    let Some(first) = notes.first() else { return };
    if flag(first, "system") {
        if let Some(state) = review_state(&s(first, "/body")) {
            let c = map_note(first);
            out.reviews.push(PrReview {
                id: c.id,
                author: c.author,
                state: state.into(),
                body: String::new(),
                submitted_at: c.created_at,
            });
        }
        return;
    }
    if flag(d, "individual_note") {
        out.comments.push(map_note(first));
        return;
    }
    let position = first.get("position").filter(|p| !p.is_null());
    let line = |key: &str| position.and_then(|p| p.get(key)).and_then(Value::as_u64).map(|n| n as u32);
    let (side, line) = match (line("new_line"), line("old_line")) {
        (Some(n), _) => ("new", Some(n)),
        (None, old) => ("old", old),
    };
    let resolvable: Vec<&&Value> = notes.iter().filter(|n| flag(n, "resolvable")).collect();
    out.threads.push(PrThread {
        id: s(d, "/id"),
        path: position.and_then(|p| opt_s(p, "/new_path").or_else(|| opt_s(p, "/old_path"))),
        side: side.into(),
        line,
        // GitLab moves positions to new versions for as long as the line exists.
        outdated: position.is_some_and(|p| s(p, "/head_sha") != head),
        resolved: !resolvable.is_empty() && resolvable.iter().all(|n| flag(n, "resolved")),
        can_resolve: !resolvable.is_empty(),
        can_reply: true,
        diff_hunk: None,
        comments: notes.into_iter().filter(|n| !flag(n, "system")).map(map_note).collect(),
    });
}

fn position(c: &LineComment, refs: &Value) -> Value {
    json!({
        "position_type": "text",
        "base_sha": s(refs, "/base_sha"),
        "start_sha": s(refs, "/start_sha"),
        "head_sha": s(refs, "/head_sha"),
        "old_path": c.old_path.as_deref().unwrap_or(&c.path),
        "new_path": c.path,
        "old_line": c.old_line,
        "new_line": c.new_line,
    })
}

impl GitLab<'_> {
    fn mr_path(project: &str, iid: u64) -> String {
        format!("/projects/{}/merge_requests/{iid}", encode_segment(project))
    }

    async fn get_value(&self, path: &str) -> Result<Value, TwigError> {
        Ok(self.get(path).await?.json().await?)
    }

    async fn send(&self, method: reqwest::Method, path: &str, body: &Value) -> Result<reqwest::Response, TwigError> {
        let resp = self.auth(self.client.request(method, self.api(path))).json(body).send().await?;
        check(NAME, resp).await
    }

    async fn post(&self, path: &str, body: Value) -> Result<reqwest::Response, TwigError> {
        self.send(reqwest::Method::POST, path, &body).await
    }

    /// Draft comments of the token's user that aren't published yet.
    async fn has_drafts(&self, mr: &str) -> Result<bool, TwigError> {
        let v = self.get_value(&format!("{mr}/draft_notes?per_page=1")).await?;
        Ok(v.as_array().is_some_and(|a| !a.is_empty()))
    }

    pub async fn conversation(&self, project: &str, iid: u64) -> Result<PrConversation, TwigError> {
        let mr = Self::mr_path(project, iid);
        let (detail, user, drafts) = tokio::join!(self.get_value(&mr), self.get_value("/user"), self.has_drafts(&mr));
        let detail = detail?;
        let head = s(&detail, "/diff_refs/head_sha");
        let mut out = PrConversation {
            // Only hints for the UI: a token without the scope still reads.
            viewer_is_author: user.is_ok_and(|u| u.get("id").is_some() && u.get("id") == detail.pointer("/author/id")),
            has_pending_review: drafts.unwrap_or(false),
            ..Default::default()
        };
        let mut page = "1".to_string();
        for n in 1..=MAX_PAGES {
            let resp = self.get(&format!("{mr}/discussions?per_page=100&page={page}")).await?;
            let next = next_page(resp.headers());
            for d in resp.json::<Vec<Value>>().await? {
                add_discussion(&mut out, &d, &head);
            }
            match next {
                Some(p) => page = p,
                None => break,
            }
            out.truncated = n == MAX_PAGES;
        }
        Ok(out)
    }

    pub async fn add_comment(&self, project: &str, iid: u64, body: &str) -> Result<(), TwigError> {
        self.post(&format!("{}/notes", Self::mr_path(project, iid)), json!({ "body": body })).await?;
        Ok(())
    }

    pub async fn reply(&self, project: &str, iid: u64, thread_id: &str, body: &str) -> Result<(), TwigError> {
        let path = format!("{}/discussions/{}/notes", Self::mr_path(project, iid), encode_segment(thread_id));
        self.post(&path, json!({ "body": body })).await?;
        Ok(())
    }

    pub async fn set_resolved(&self, project: &str, iid: u64, thread_id: &str, resolved: bool) -> Result<(), TwigError> {
        let path = format!("{}/discussions/{}", Self::mr_path(project, iid), encode_segment(thread_id));
        self.send(reqwest::Method::PUT, &path, &json!({ "resolved": resolved })).await?;
        Ok(())
    }

    async fn approve(&self, mr: &str, sha: &str) -> Result<(), TwigError> {
        let resp = self
            .auth(self.client.post(self.api(&format!("{mr}/approve"))))
            .json(&json!({ "sha": sha }))
            .send()
            .await?;
        match resp.status().as_u16() {
            // Not about the token, which has just been used to read the request.
            401 => Err(TwigError::Hosting(
                "GitLab refused the approval: you have already approved this merge request, or you may not approve it.".into(),
            )),
            _ => check(NAME, resp).await.map(|_| ()),
        }
    }

    async fn delete_drafts(&self, mr: &str, ids: &[u64]) {
        for id in ids {
            let _ = self.send(reqwest::Method::DELETE, &format!("{mr}/draft_notes/{id}"), &Value::Null).await;
        }
    }

    /// Submit a review. Returns a note for the user when part of it had no
    /// effect. Comments go out as drafts first, so either all of them are
    /// published or none.
    pub async fn submit_review(&self, project: &str, iid: u64, review: &ReviewSubmission) -> Result<Option<String>, TwigError> {
        let mr = Self::mr_path(project, iid);
        let refs = self.get_value(&mr).await?.get("diff_refs").cloned().unwrap_or(Value::Null);
        if s(&refs, "/head_sha") != review.head_sha {
            return Err(TwigError::Hosting(
                "New commits were pushed to this merge request. Refresh it and check your comments before submitting.".into(),
            ));
        }
        if let Some(c) = review.single_comment() {
            self.post(&format!("{mr}/discussions"), json!({ "body": c.body, "position": position(c, &refs) })).await?;
            return Ok(None);
        }
        let changes = review.event == ReviewEvent::RequestChanges;
        let publish = changes || !review.comments.is_empty();
        if publish && self.has_drafts(&mr).await? {
            return Err(TwigError::Hosting(
                "You have unpublished draft comments on this merge request. Publish or delete them on GitLab first: submitting this review would publish them too.".into(),
            ));
        }

        let mut drafts = Vec::new();
        for c in &review.comments {
            let created = match self.post(&format!("{mr}/draft_notes"), json!({ "note": c.body, "position": position(c, &refs) })).await {
                Ok(resp) => resp.json::<Value>().await.map_err(TwigError::from),
                Err(e) => Err(e),
            };
            match created {
                Ok(v) => drafts.extend(v.get("id").and_then(Value::as_u64)),
                Err(e) => {
                    self.delete_drafts(&mr, &drafts).await;
                    return Err(TwigError::Hosting(format!("Nothing was submitted. {}: {e}", c.describe())));
                }
            }
        }
        // Before anything becomes visible: this is the step likely to be refused.
        if review.event == ReviewEvent::Approve {
            if let Err(e) = self.approve(&mr, &review.head_sha).await {
                self.delete_drafts(&mr, &drafts).await;
                return Err(e);
            }
        }
        if publish {
            let state = if changes { "requested_changes" } else { "reviewed" };
            if let Err(e) = self.post(&format!("{mr}/draft_notes/bulk_publish"), json!({ "reviewer_state": state })).await {
                self.delete_drafts(&mr, &drafts).await;
                return Err(TwigError::Hosting(format!("The comments could not be published. {e}")));
            }
        }
        if !review.body.trim().is_empty() {
            if let Err(e) = self.add_comment(project, iid, &review.body).await {
                // Submitting again would repeat what is already there.
                return Ok(Some(format!("The review was submitted, but without its summary. {e}")));
            }
        }
        if changes && !self.changes_requested(&mr).await {
            return Ok(Some(
                "Your comments were posted, but GitLab did not record a request for changes (you may not be a reviewer, or this GitLab version can't do it through its API).".into(),
            ));
        }
        Ok(None)
    }

    /// Whether the user is listed as requesting changes. Older servers ignore
    /// `reviewer_state` without saying so.
    async fn changes_requested(&self, mr: &str) -> bool {
        let reviewers = format!("{mr}/reviewers");
        let (user, reviewers) = tokio::join!(self.get_value("/user"), self.get_value(&reviewers));
        match (user, reviewers) {
            (Ok(user), Ok(list)) => list.as_array().into_iter().flatten().any(|r| {
                r.pointer("/user/id").is_some() && r.pointer("/user/id") == user.get("id") && s(r, "/state") == "requested_changes"
            }),
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::review::tests::{line, submission};
    use super::super::test_server::{serve, Request, TestServer};
    use super::*;

    const MR: &str = "/api/v4/projects/g%2Fp/merge_requests/3";

    fn mr() -> Value {
        json!({ "iid": 3, "author": { "id": 1 }, "diff_refs": { "base_sha": "b", "start_sha": "s", "head_sha": "abc123" } })
    }

    /// A server where everything works; `special` answers first.
    async fn gitlab(special: impl Fn(&str) -> Option<(u16, Value)> + Send + Sync + 'static) -> TestServer {
        serve(move |req: &Request| {
            let route = req.route().replace(MR, "MR");
            if let Some((status, body)) = special(&route) {
                return (status, "", body);
            }
            let body = match route.as_str() {
                "GET MR" => mr(),
                "GET MR/draft_notes" => json!([]),
                "GET /api/v4/user" => json!({ "id": 9, "username": "me" }),
                "GET MR/reviewers" => json!([{ "user": { "id": 9 }, "state": "requested_changes" }]),
                "POST MR/draft_notes" => json!({ "id": 55 }),
                _ => json!({}),
            };
            (200, "", body)
        })
        .await
    }

    async fn submit(server: &TestServer, review: ReviewSubmission) -> (Result<Option<String>, TwigError>, Vec<String>) {
        let client = reqwest::Client::new();
        let api = GitLab { client: &client, base: &server.base, token: "tok" };
        let result = api.submit_review("g/p", 3, &review).await;
        (result, server.writes().iter().map(|r| r.replace(MR, "MR")).collect())
    }

    #[test]
    fn maps_discussions() {
        let note = |body: &str, extra: Value| {
            let mut n = json!({ "id": 5, "body": body, "author": { "username": "ann" }, "created_at": "t", "system": false });
            for (k, v) in extra.as_object().unwrap() {
                n[k] = v.clone();
            }
            n
        };
        let pos = |head: &str, old: Value, new: Value| json!({ "position": { "head_sha": head, "old_path": "o.rs", "new_path": "n.rs", "old_line": old, "new_line": new }, "resolvable": true, "resolved": false });
        let mut out = PrConversation::default();
        for d in [
            json!({ "id": "a", "individual_note": true, "notes": [note("hello", json!({}))] }),
            json!({ "id": "b", "individual_note": true, "notes": [note("approved this merge request", json!({ "system": true }))] }),
            json!({ "id": "c", "individual_note": true, "notes": [note("added 1 commit", json!({ "system": true }))] }),
            json!({ "id": "d", "individual_note": false, "notes": [note("line", pos("H", json!(3), json!(4))), note("reply", json!({ "resolvable": true, "resolved": true }))] }),
            json!({ "id": "e", "individual_note": false, "notes": [note("old", pos("G", json!(3), Value::Null))] }),
            json!({ "id": "f", "individual_note": false, "notes": [note("general", json!({ "resolvable": true, "resolved": true }))] }),
        ] {
            add_discussion(&mut out, &d, "H");
        }
        assert_eq!(out.comments.len(), 1);
        assert_eq!(out.reviews.len(), 1);
        assert_eq!(out.reviews[0].state, "approved");
        let got: Vec<_> = out.threads.iter().map(|t| (t.id.as_str(), t.path.as_deref(), t.side.as_str(), t.line, t.outdated, t.resolved)).collect();
        assert_eq!(
            got,
            [
                ("d", Some("n.rs"), "new", Some(4), false, false),
                ("e", Some("n.rs"), "old", Some(3), true, false),
                ("f", None, "old", None, false, true),
            ]
        );
        assert_eq!(out.threads[0].comments.len(), 2);
    }

    #[tokio::test]
    async fn follows_pages() {
        let server = serve(|req| {
            let d = |id: &str| json!([{ "id": id, "notes": [{ "id": 1, "body": id }] }]);
            if req.path.contains("/discussions") {
                if req.path.ends_with("page=1") { (200, "x-next-page: 2\r\n", d("one")) } else { (200, "x-next-page: \r\n", d("two")) }
            } else if req.path.ends_with("/user") {
                (403, "", json!({ "error": "insufficient_scope" }))
            } else {
                (200, "", if req.path.contains("draft_notes") { json!([{}]) } else { mr() })
            }
        })
        .await;
        let client = reqwest::Client::new();
        let api = GitLab { client: &client, base: &server.base, token: "tok" };
        let c = api.conversation("g/p", 3).await.unwrap();
        assert_eq!(c.threads.len(), 2);
        assert!(c.has_pending_review && !c.viewer_is_author && !c.truncated);
        assert!(server.requests().iter().all(|r| r.headers.contains("private-token: tok")));
    }

    #[tokio::test]
    async fn publishes_a_review_in_one_go() {
        let server = gitlab(|_| None).await;
        let comments = vec![line("a.rs", Some(2), None, "x"), line("a.rs", Some(4), Some(5), "y")];
        let (result, writes) = submit(&server, submission(ReviewEvent::RequestChanges, "please", comments)).await;
        assert_eq!(result.unwrap(), None);
        assert_eq!(writes, ["POST MR/draft_notes", "POST MR/draft_notes", "POST MR/draft_notes/bulk_publish", "POST MR/notes"]);
        let draft = server.body_of(&format!("POST {MR}/draft_notes"));
        assert_eq!(draft["position"]["old_line"], 2);
        assert_eq!(draft["position"]["new_line"], Value::Null);
        assert_eq!(draft["position"]["start_sha"], "s");
        assert_eq!(server.body_of(&format!("POST {MR}/draft_notes/bulk_publish")), json!({ "reviewer_state": "requested_changes" }));
    }

    #[tokio::test]
    async fn a_refused_part_leaves_nothing_behind() {
        let two = || vec![line("a.rs", None, Some(2), "x"), line("b.rs", None, Some(5), "y")];
        let server = gitlab(|r| (r == "POST MR/approve").then(|| (401, json!({ "message": "401 Unauthorized" })))).await;
        let (result, writes) = submit(&server, submission(ReviewEvent::Approve, "ok", two())).await;
        assert!(result.unwrap_err().to_string().contains("already approved"));
        assert_eq!(writes[2..], ["POST MR/approve", "DELETE MR/draft_notes/55", "DELETE MR/draft_notes/55"]);

        let server = gitlab(|r| (r == "POST MR/draft_notes").then(|| (400, json!({ "message": "line_code can't be blank" })))).await;
        let (result, writes) = submit(&server, submission(ReviewEvent::Comment, "", two())).await;
        let message = result.unwrap_err().to_string();
        assert!(message.contains("a.rs:2") && message.contains("line_code"), "{message}");
        assert_eq!(writes, ["POST MR/draft_notes"]);
    }

    #[tokio::test]
    async fn refuses_a_changed_request_and_foreign_drafts() {
        let server = gitlab(|r| (r == "GET MR").then(|| (200, json!({ "diff_refs": { "head_sha": "def" } })))).await;
        let (result, writes) = submit(&server, submission(ReviewEvent::Approve, "", vec![])).await;
        assert!(result.unwrap_err().to_string().contains("New commits"));
        assert!(writes.is_empty());

        let server = gitlab(|r| (r == "GET MR/draft_notes").then(|| (200, json!([{ "id": 1 }])))).await;
        let (result, writes) = submit(&server, submission(ReviewEvent::RequestChanges, "x", vec![])).await;
        assert!(result.unwrap_err().to_string().contains("draft comments"));
        assert!(writes.is_empty());
    }

    #[tokio::test]
    async fn says_when_the_request_for_changes_was_ignored() {
        let server = gitlab(|r| (r == "GET MR/reviewers").then(|| (200, json!([{ "user": { "id": 9 }, "state": "reviewed" }])))).await;
        let (result, _) = submit(&server, submission(ReviewEvent::RequestChanges, "x", vec![])).await;
        assert!(result.unwrap().unwrap().contains("did not record"));
    }

    #[tokio::test]
    async fn one_comment_is_a_plain_discussion() {
        let server = gitlab(|_| None).await;
        let (result, writes) = submit(&server, submission(ReviewEvent::Comment, "", vec![line("a.rs", None, Some(1), "x")])).await;
        result.unwrap();
        assert_eq!(writes, ["POST MR/discussions"]);
    }
}
