// ── Hosting integrations (GitHub / GitLab / Gitea) ──────────────────
// Mirrors src-tauri/src/hosting/{types,remote,review}.rs and commands/hosting.rs.

import type { DiffHunk } from "./git";

export type ProviderKind = "github" | "gitlab" | "gitea";

export interface HostedRemote {
  provider: ProviderKind;
  remote_name: string;
  host: string;
  owner: string;
  repo: string;
  project_path: string;
  web_url: string;
}

export interface HostingInfo {
  github_host: string;
  github_api_base: string;
  github_oauth_available: boolean;
  gitlab_base: string | null;
  gitea_base: string | null;
}

export interface PrLabel {
  name: string;
  color: string | null;
}

export type PrState = "open" | "closed" | "merged";
export type PrFilter = "open" | "closed" | "merged" | "all";
export type ReviewState = "approved" | "changes_requested" | "review_required";
export type CiState = "success" | "failure" | "pending" | "neutral" | "none";

export interface PrSummary {
  number: number;
  title: string;
  state: PrState;
  draft: boolean;
  author: string;
  author_avatar: string | null;
  head_ref: string;
  head_sha: string;
  head_repo: string | null;
  base_ref: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  comments: number;
  review_state: ReviewState | null;
  ci_state: CiState | null;
  labels: PrLabel[];
}

export interface PrPage {
  items: PrSummary[];
  next_cursor: string | null;
}

export interface PrDetail {
  summary: PrSummary;
  body: string;
  additions: number | null;
  deletions: number | null;
  changed_files: number | null;
  commits: number | null;
  mergeable_state: string | null;
}

export interface PrFile {
  path: string;
  old_path: string | null;
  status: "added" | "deleted" | "modified" | "renamed";
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  patch_missing: boolean;
}

// ── Reviews ─────────────────────────────────────────────────────────

export type DiffSide = "old" | "new";

export interface PrComment {
  id: string;
  author: string;
  body: string;
  created_at: string;
}

export interface PrThread {
  /** Opaque; passed back to reply or resolve. */
  id: string;
  path: string | null;
  side: DiffSide;
  line: number | null;
  outdated: boolean;
  resolved: boolean;
  can_resolve: boolean;
  can_reply: boolean;
  diff_hunk: string | null;
  comments: PrComment[];
}

export interface PrReview {
  id: string;
  author: string;
  state: "approved" | "changes_requested" | "commented" | "dismissed";
  body: string;
  submitted_at: string;
}

export interface PrConversation {
  threads: PrThread[];
  comments: PrComment[];
  reviews: PrReview[];
  viewer_is_author: boolean;
  /** An unsubmitted review started on the website. */
  has_pending_review: boolean;
  truncated: boolean;
}

export type ReviewEvent = "comment" | "approve" | "request_changes";

export interface LineComment {
  path: string;
  old_path: string | null;
  old_line: number | null;
  new_line: number | null;
  body: string;
}

export interface ReviewSubmission {
  event: ReviewEvent;
  body: string;
  head_sha: string;
  comments: LineComment[];
}

export interface CiCheck {
  name: string;
  state: Exclude<CiState, "none">;
  description: string | null;
  url: string | null;
}

export interface CiStatus {
  sha: string;
  state: CiState;
  checks: CiCheck[];
}

export interface DeviceFlowStart {
  flow_id: number;
  user_code: string;
  verification_uri: string;
  expires_in: number;
}
