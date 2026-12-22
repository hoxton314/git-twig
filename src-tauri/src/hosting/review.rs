//! Provider-agnostic model of a pull/merge request review: the conversation
//! shown in the UI and the review the user submits.
//! Mirrored in `src/lib/types/hosting.ts`.

use serde::{Deserialize, Serialize};

use crate::error::TwigError;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrComment {
    pub id: String,
    pub author: String,
    /// Raw markdown (rendered safely by the UI).
    pub body: String,
    pub created_at: String,
}

/// Comments that belong together, usually on a line of the diff.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrThread {
    /// Opaque; passed back to reply to or resolve the thread.
    pub id: String,
    /// `None` for a discussion about the whole request (GitLab).
    pub path: Option<String>,
    /// `old` or `new`: which side of the diff `line` counts.
    pub side: String,
    /// `None` for a comment on the whole file.
    pub line: Option<u32>,
    /// The line has changed since, so `line` no longer points into the diff.
    pub outdated: bool,
    pub resolved: bool,
    pub can_resolve: bool,
    pub can_reply: bool,
    /// The diff the thread was started on, when the provider keeps it.
    pub diff_hunk: Option<String>,
    pub comments: Vec<PrComment>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrReview {
    pub id: String,
    pub author: String,
    /// `approved`, `changes_requested`, `commented` or `dismissed`.
    pub state: String,
    pub body: String,
    pub submitted_at: String,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct PrConversation {
    pub threads: Vec<PrThread>,
    pub comments: Vec<PrComment>,
    pub reviews: Vec<PrReview>,
    /// The token's user opened this request (and usually can't approve it).
    pub viewer_is_author: bool,
    /// The user has an unsubmitted review on the website. Submitting another
    /// one would fail or publish those comments along with it.
    pub has_pending_review: bool,
    /// There is more than was loaded.
    pub truncated: bool,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ReviewEvent {
    Comment,
    Approve,
    RequestChanges,
}

/// A new comment on one line: `old_line` for a removed line, `new_line` for
/// an added one, both for an unchanged one.
#[derive(Debug, Clone, Deserialize)]
pub struct LineComment {
    pub path: String,
    pub old_path: Option<String>,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    pub body: String,
}

impl LineComment {
    /// Side and line for providers that take just one of them.
    pub fn anchor(&self) -> Option<(&'static str, u32)> {
        self.new_line
            .map(|n| ("new", n))
            .or_else(|| self.old_line.map(|n| ("old", n)))
    }

    pub fn describe(&self) -> String {
        match self.anchor() {
            Some((_, line)) => format!("{}:{line}", self.path),
            None => self.path.clone(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReviewSubmission {
    pub event: ReviewEvent,
    pub body: String,
    /// The head commit the user looked at.
    pub head_sha: String,
    pub comments: Vec<LineComment>,
}

impl ReviewSubmission {
    pub fn validate(&self) -> Result<(), TwigError> {
        let invalid = |m: &str| Err(TwigError::InvalidArgument(m.into()));
        if self.head_sha.is_empty() || !self.head_sha.chars().all(|c| c.is_ascii_hexdigit()) {
            return invalid("the review has no commit");
        }
        if self.comments.iter().any(|c| c.body.trim().is_empty() || c.anchor().is_none()) {
            return invalid("a review comment has no text or no line");
        }
        let empty = self.body.trim().is_empty();
        match self.event {
            ReviewEvent::Comment if empty && self.comments.is_empty() => invalid("the review is empty"),
            ReviewEvent::RequestChanges if empty => invalid("say which changes you request"),
            _ => Ok(()),
        }
    }

    /// One comment and nothing else: posted directly, not as a review.
    pub fn single_comment(&self) -> Option<&LineComment> {
        match self.comments.as_slice() {
            [one] if self.event == ReviewEvent::Comment && self.body.trim().is_empty() => Some(one),
            _ => None,
        }
    }
}

/// Lists stop after this many pages (of 50–100 entries).
pub(super) const MAX_PAGES: u32 = 20;

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub fn line(path: &str, old: Option<u32>, new: Option<u32>, body: &str) -> LineComment {
        LineComment { path: path.into(), old_path: None, old_line: old, new_line: new, body: body.into() }
    }

    pub fn submission(event: ReviewEvent, body: &str, comments: Vec<LineComment>) -> ReviewSubmission {
        ReviewSubmission { event, body: body.into(), head_sha: "abc123".into(), comments }
    }

    #[test]
    fn validates_submissions() {
        let c = || vec![line("a", None, Some(1), "x")];
        assert!(submission(ReviewEvent::Approve, "", vec![]).validate().is_ok());
        assert!(submission(ReviewEvent::Comment, " ", vec![]).validate().is_err());
        assert!(submission(ReviewEvent::Comment, "", c()).validate().is_ok());
        assert!(submission(ReviewEvent::RequestChanges, "", c()).validate().is_err());
        assert!(submission(ReviewEvent::Comment, "", vec![line("a", None, None, "x")]).validate().is_err());
        assert!(submission(ReviewEvent::Comment, "", vec![line("a", None, Some(1), " ")]).validate().is_err());
        let mut no_sha = submission(ReviewEvent::Approve, "", vec![]);
        no_sha.head_sha = "main".into();
        assert!(no_sha.validate().is_err());
    }

    #[test]
    fn anchors_unchanged_lines_on_the_new_side() {
        assert_eq!(line("a", Some(3), Some(5), "").anchor(), Some(("new", 5)));
        assert_eq!(line("a", Some(3), None, "").anchor(), Some(("old", 3)));
    }
}
