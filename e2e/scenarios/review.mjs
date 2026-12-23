// Reviewing a pull request: threads, replies, line comments, submitting — against a fake GitHub server.
import { createServer } from "node:http";
import { assert, assertEqual, scenario, until } from "../harness.mjs";

const HEAD = "a".repeat(40);
const NEW_HEAD = "b".repeat(40);
const time = (minutes) => new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();

/** Just enough of the REST and GraphQL API for one pull request, with memory. */
const github = {
  head: HEAD,
  patch: "@@ -1,4 +1,5 @@\n import a\n-old call\n+new call\n+another call\n \n end",
  writes: [],
  comments: [{ id: "IC1", author: { login: "ann" }, body: "Could you **review** this?", createdAt: time(1) }],
  reviews: [],
  threads: [
    {
      id: "T1", path: "src/app.ts", line: 2, diffSide: "RIGHT", isResolved: false, isOutdated: false, subjectType: "LINE",
      viewerCanReply: true, viewerCanResolve: true, viewerCanUnresolve: true,
      comments: { pageInfo: {}, nodes: [{ id: "RC1", author: { login: "bob" }, body: "Why this call?", createdAt: time(2), state: "SUBMITTED", diffHunk: "@@ -1,4 +1,5 @@\n import a\n-old call\n+new call" }] },
    },
  ],

  graphql({ query, variables }) {
    const thread = this.threads.find((t) => t.id === variables.id);
    if (query.includes("addPullRequestReviewThreadReply")) {
      thread.comments.nodes.push({ id: `RC${Date.now()}`, author: { login: "me" }, body: variables.body, createdAt: time(5), state: "SUBMITTED" });
      return { addPullRequestReviewThreadReply: { comment: { state: "SUBMITTED" } } };
    }
    if (query.startsWith("mutation")) {
      thread.isResolved = !query.includes("unresolveReviewThread");
      return {};
    }
    if (query.includes("reviewThreads")) {
      const conn = (nodes) => ({ pageInfo: { hasNextPage: false, endCursor: null }, nodes });
      return {
        repository: {
          pullRequest: { viewerDidAuthor: false, comments: conn(this.comments), reviews: conn(this.reviews), reviewThreads: conn(this.threads) },
        },
      };
    }
    return {
      repository: {
        pullRequests: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [{
            number: 7, title: "Call it twice", state: "OPEN", isDraft: false, url: "https://git.test/acme/app/pull/7", createdAt: time(0), updatedAt: time(0),
            author: { login: "ann" }, headRefName: "twice", headRefOid: this.head, baseRefName: "main", isCrossRepository: false,
            reviewDecision: this.reviews.some((r) => r.state === "APPROVED") ? "APPROVED" : "REVIEW_REQUIRED",
          }],
        },
      },
    };
  },

  rest(route, body) {
    switch (route) {
      case "GET /pulls/7":
        return {
          number: 7, title: "Call it twice", state: "open", user: { login: "ann" }, body: "Now with *two* calls.", changed_files: 1, additions: 2, deletions: 1,
          head: { ref: "twice", sha: this.head, repo: { full_name: "acme/app" } }, base: { ref: "main", repo: { full_name: "acme/app" } },
          html_url: "https://git.test/acme/app/pull/7", created_at: time(0), updated_at: time(0),
        };
      case "GET /pulls/7/files":
        return [{ filename: "src/app.ts", status: "modified", additions: 2, deletions: 1, patch: this.patch }];
      case "POST /pulls/7/reviews":
        this.reviews.push({ id: "R1", author: { login: "me" }, state: "APPROVED", body: body.body ?? "", submittedAt: time(9) });
        return {};
      case "POST /issues/7/comments":
        this.comments.push({ id: "IC2", author: { login: "me" }, body: body.body, createdAt: time(8) });
        return {};
      default:
        return route.startsWith("GET /commits/") ? { state: "pending", statuses: [], check_runs: [], total_count: 0 } : {};
    }
  },
};

const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : null;
  const path = req.url.split("?")[0];
  const route = `${req.method} ${path.replace("/api/v3/repos/acme/app", "")}`;
  let answer;
  if (path === "/api/graphql") {
    if (body.query.startsWith("mutation")) github.writes.push({ route: "graphql", body: body.variables });
    answer = { data: github.graphql(body) };
  } else {
    if (req.method !== "GET") github.writes.push({ route, body });
    answer = github.rest(route, body);
  }
  res.writeHead(req.headers.authorization === "Bearer e2e-token" ? 200 : 401, { "Content-Type": "application/json" });
  res.end(JSON.stringify(answer));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
server.unref();

await scenario("Review", {
  settings: {
    github_host: "git.test",
    github_api_url: `http://127.0.0.1:${server.address().port}/api/v3`,
    // Without a keyring, as here, Twig keeps using the token from this file.
    github_token: "e2e-token",
  },

  setup(world) {
    const repo = world.repo("repo");
    repo.commit("base", { "src/app.ts": "import a\n" });
    repo.git("remote", "add", "origin", "https://git.test/acme/app.git");
    return [repo];
  },

  async test(app, step) {
    const lastWrite = (route) => until(() => github.writes.findLast((w) => w.route === route), `a request to ${route}`);
    const value = async (css) => {
      await app.s.waitFor(css);
      return app.js("return document.querySelector(arguments[0]).value;", css);
    };
    const lineButton = (n) => app.click(`.hunk .ln-btn[aria-label="Comment on line ${n}"]`);

    await step("the conversation shows comments and threads", async () => {
      await app.action("Show pull requests");
      await app.sees(".pr-view .pr-title", "Call it twice");
      await app.sees(".conversation .entry", "Could you review this?");
      await app.sees(".conversation .thread .context", "new call");
      await app.fill('.conversation > .comment-box textarea', "Looking at it");
      await app.click(".conversation > .comment-box .btn.primary");
      await app.sees(".conversation .entry", "Looking at it");
      await app.accessible("pull request conversation");
    });

    await step("a thread leads to its line, takes a reply and gets resolved", async () => {
      await app.click(".conversation .thread button.place", "src/app.ts:2");
      await app.sees(".file .below .thread", "Why this call?");
      await app.click(".file .thread .actions .link", "Reply");
      await app.fill(".file .thread textarea", "Because it is needed");
      await app.click(".file .thread .btn.primary");
      await app.sees(".file .thread .comment", "Because it is needed");
      assertEqual((await lastWrite("graphql")).body, { id: "T1", body: "Because it is needed" }, "the reply");
      await app.click(".file .thread .actions .link", "Resolve");
      await app.sees(".file .thread .tag", "Resolved");
      assert(!(await app.has(".file .thread .comment")), "a resolved thread should be folded");
    });

    await step("line comments wait for the review", async () => {
      await lineButton(3);
      await app.fill(".file .comment-box textarea", "Twice?");
      await app.click(".file .comment-box .btn", "Add to review");
      await app.sees(".file .draft", "Twice?");
      // A text that wasn't sent survives leaving the panel.
      await lineButton(1);
      await app.fill(".file .comment-box textarea", "half a thought");
      await app.accessible("pull request files with a draft");
      const widths = await app.js("return Array.from(document.querySelectorAll('.unified-table .lineno'), (e) => e.offsetWidth);");
      assert(widths.length > 0 && Math.max(...widths) < 70, `the comment box widened the line number columns: ${widths}`);
      await app.key("Escape"); // Leaves the text box…
      await app.key("Escape"); // …and then the panel.
      await app.noDialog();
      assert(!github.writes.some((w) => w.route.startsWith("POST /pulls")), "a draft was sent");
      await app.action("Show pull requests");
      await app.sees(".review-bar .pending", "1 comment to submit");
      await app.click(".pr-view .tab", "Files");
      await app.sees(".file .draft", "Twice?");
      assertEqual(await value(".file .comment-box textarea"), "half a thought", "the unsent text");
      await app.click(".file .comment-box .btn", "Comment now");
      const single = await lastWrite("POST /pulls/7/comments");
      assertEqual(single.body, { path: "src/app.ts", line: 1, side: "RIGHT", body: "half a thought", commit_id: HEAD }, "the single comment");
    });

    await step("drafts follow their line after new commits", async () => {
      github.head = NEW_HEAD;
      github.patch = "@@ -1,4 +1,6 @@\n import a\n+import b\n-old call\n+new call\n+another call\n \n end";
      await app.click('.panel .icon-btn[aria-label="Refresh"]');
      await app.sees(".review-bar .pending", "1 comment to submit");
      await app.click(".review-bar .btn", "Finish review");
      await app.fill(".review-bar textarea", "Fine by me");
      await app.click(".review-bar label", "Approve");
      await app.click(".review-bar .btn", "Submit review");
      await app.toast("Review submitted");
      assertEqual(
        (await lastWrite("POST /pulls/7/reviews")).body,
        { commit_id: NEW_HEAD, event: "APPROVE", comments: [{ path: "src/app.ts", line: 4, side: "RIGHT", body: "Twice?" }], body: "Fine by me" },
        "the review",
      );
      await app.sees(".review-bar .pending", "to submit", { gone: true });
      await app.click(".pr-view .tab", "Conversation");
      await app.sees(".conversation .entry.approved", "Fine by me");
      await app.sees(".row .badge, .row", "Approved");
    });

    await step("a draft whose line is gone holds the review back", async () => {
      await app.click(".pr-view .tab", "Files");
      await lineButton(4);
      await app.fill(".file .comment-box textarea", "Is this right?");
      await app.click(".file .comment-box .btn", "Add to review");
      github.patch = "@@ -1,2 +1,2 @@\n import a\n-old call\n+something else";
      await app.click('.panel .icon-btn[aria-label="Refresh"]');
      await app.sees(".lost .draft", "Is this right?");
      await app.click(".lost .link", "Move to the summary");
      await app.sees(".review-bar .pending", "to submit", { gone: true });
      await app.click(".review-bar .btn", "Finish review");
      assertEqual(await value(".review-bar textarea"), "`src/app.ts`: Is this right?", "the summary");
    });
  },
});
