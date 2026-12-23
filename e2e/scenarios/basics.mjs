// Opening, staging, committing, comparing, squashing, searching, large diffs,
// cloning, the "+" menu and the dashboard.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { scenario, until } from "../harness.mjs";

// A 20k-line file whose every line changes: a 40k-row diff (windowing test).
const BIG_LINES = 20_000;
const lines = (fn) => Array.from({ length: BIG_LINES }, (_, i) => `${fn(i)}\n`).join("");

let repo;

await scenario("Basics", {
  setup(world) {
    repo = world.repo("repo");
    repo.commit("initial commit", {
      "README.md": "hello\n",
      "big.txt": lines((i) => `line ${i}`),
      "scattered.txt": lines((i) => `row ${i}`),
    });
    // Installed after the initial commit: its output must show up in the app.
    repo.hook("pre-commit", "echo 'e2e pre-commit hook ran'");
    repo.write("notes.txt", "from the e2e test\n");
    // Every 10th line changes: ~2000 small hunks, too many rows to render unwindowed.
    repo.write("scattered.txt", lines((i) => (i % 10 === 0 ? `ROW ${i}` : `row ${i}`)));
    repo.write("big.txt", lines((i) => `LINE ${i}`) + "needle-at-the-end\n");
    // Another repository in the default folder, found by the "+" menu search.
    world.repo("extra-proj").commit("extra");
    return [repo];
  },

  async test(app, step, { tmp, env }) {
    const session = app.s;

    await step("app starts and restores the repo tab", async () => {
      await session.waitFor(".commit-row .summary", { pred: (t) => t.includes("initial commit") });
    });

    await step("untracked file is listed and can be staged", async () => {
      // Row actions show on hover/selection: select the row like a user would.
      const rows = await session.waitFor(".file-item", { pred: (t) => t.some((x) => x.includes("notes.txt")) });
      const texts = await session.texts(".file-item");
      await session.click(rows[texts.findIndex((t) => t.includes("notes.txt"))]);
      const [stage] = await session.waitFor('.file-item.selected button[aria-label="Stage file"]');
      await session.click(stage);
      await until(() => repo.git("diff", "--cached", "--name-only").includes("notes.txt"), "notes.txt staged");
    });

    await step("commit creates a new commit", async () => {
      const box = await session.find('textarea[aria-label="Commit message"]');
      await session.type(box, "add notes from e2e");
      await session.click(await session.find(".commit-btn"));
      await session.waitFor(".commit-row .summary", { pred: (t) => t.includes("add notes from e2e") });
      await session.waitFor(".hook-output", { pred: (t) => t.some((x) => x.includes("e2e pre-commit hook ran") && x.includes("pre-commit")) });
      await session.click(await session.find('button[aria-label="Dismiss hook output"]'));
      const log = repo.git("log", "--format=%s", "-n", "2").trim().split("\n");
      if (log[0] !== "add notes from e2e" || log[1] !== "initial commit") {
        throw new Error(`unexpected history: ${JSON.stringify(log)}`);
      }
      // Only the pre-modified big.txt (used by the next step) is left.
      const status = repo.git("status", "--porcelain").replace(/\n$/, "");
      if (status !== " M big.txt\n M scattered.txt") throw new Error(`unexpected status: ${JSON.stringify(status)}`);
    });

    await step("Ctrl-clicking a second commit compares the two", async () => {
      await session.click(await session.findByText(".commit-row", "add notes from e2e"));
      await session.waitFor(".diff-title .oid");
      // WebDriver's element click carries no modifiers; dispatch a Ctrl-click.
      const older = await session.findByText(".commit-row", "initial commit");
      await session.execute(
        "arguments[0].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));",
        [{ "element-6066-11e4-a52e-4f735466cecf": older }],
      );
      await session.waitFor(".diff-title", { pred: (t) => t.some((x) => x.includes("Comparing")) });
      const selected = await session.execute("return document.querySelectorAll('.commit-row.selected').length;");
      if (selected !== 2) throw new Error(`expected 2 selected rows, found ${selected}`);
      await session.waitFor(".diff-files", { pred: (t) => t.some((x) => x.includes("notes.txt")) });
      // Escape clears the whole selection.
      await session.execute(
        "document.querySelector('.commit-graph')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));",
      );
      const end = Date.now() + 5_000;
      let left = -1;
      while (Date.now() < end && left !== 0) {
        left = await session.execute("return document.querySelectorAll('.commit-row.selected').length;");
        if (left !== 0) await new Promise((r) => setTimeout(r, 100));
      }
      if (left !== 0) throw new Error(`Escape left ${left} rows selected`);
    });

    await step("squashing two selected commits rewrites them into one", async () => {
      const el = (id) => ({ "element-6066-11e4-a52e-4f735466cecf": id });
      await session.click(await session.findByText(".commit-row", "add notes from e2e"));
      const older = await session.findByText(".commit-row", "initial commit");
      await session.execute(
        "arguments[0].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));",
        [el(older)],
      );
      await session.execute(
        "const r = arguments[0].getBoundingClientRect(); arguments[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 5 }));",
        [el(older)],
      );
      await session.click(await session.findByText(".context-menu .item", "Squash 2 commits"));
      const [box] = await session.waitFor('textarea[aria-label="Squashed commit message"]');
      // A bound textarea has no text content; read its value.
      const end = Date.now() + 10_000;
      let value = "";
      while (Date.now() < end && !value.includes("initial commit")) {
        value = await session.execute("return arguments[0].value;", [el(box)]);
        if (!value.includes("initial commit")) await new Promise((r) => setTimeout(r, 100));
      }
      if (!value.includes("initial commit") || !value.includes("add notes from e2e")) {
        throw new Error(`unexpected default message ${JSON.stringify(value)}`);
      }
      await app.accessible("squash dialog");
      await session.execute(
        "arguments[0].value = 'add notes from e2e'; arguments[0].dispatchEvent(new Event('input', { bubbles: true }));",
        [el(box)],
      );
      await session.click(await session.findByText("button[type=submit]", "Squash 2 Commits"));
      // Wait for the app to finish (the dialog closes) before touching the repo:
      // a plain `git status` mid-rebase takes index.lock and can make git fail
      // to re-apply the autostash (it then parks it in the stash list).
      const closeBy = Date.now() + 60_000;
      while (Date.now() < closeBy && (await session.execute("return !!document.querySelector('[aria-modal=\"true\"]');"))) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (await session.execute("return !!document.querySelector('[aria-modal=\"true\"]');")) {
        throw new Error("squash dialog did not close");
      }
      const log = repo.git("log", "--format=%s").trim();
      if (log !== "add notes from e2e") throw new Error(`unexpected history after squash: ${JSON.stringify(log)}`);
      if (!existsSync(join(repo.path, "notes.txt"))) throw new Error("notes.txt lost in the squash");
      // Autostash put the working changes back.
      const after = repo.git("status", "--porcelain").replace(/\n$/, "");
      if (after !== " M big.txt\n M scattered.txt") throw new Error(`unexpected status after squash: ${JSON.stringify(after)}`);
      const stashes = repo.git("stash", "list").trim();
      if (stashes) throw new Error(`squash left a stash entry: ${stashes}`);
    });

    await step("code search finds text and opens blame at the line", async () => {
      await session.execute(
        "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'G', code: 'KeyG', ctrlKey: true, shiftKey: true, bubbles: true }));",
      );
      const [box] = await session.waitFor('input[aria-label="Search code"]');
      await session.type(box, "from the e2e");
      await session.waitFor(".search .file-path", { pred: (t) => t.includes("notes.txt") });
      await session.waitFor(".search mark", { pred: (t) => t.some((x) => x.toLowerCase() === "from the e2e") });
      await app.accessible("code search");
      const match = await session.findByText(".search .match", "from the e2e test");
      await session.click(match);
      await session.waitFor(".line.target", { pred: (t) => t.some((x) => x.includes("from the e2e test")) });
      await app.accessible("blame");
      // Close the blame view again (Escape on the dialog) before the next step.
      await session.execute(
        "(document.querySelector('[role=dialog]') ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));",
      );
      const end = Date.now() + 5_000;
      while (Date.now() < end && (await session.execute("return document.querySelectorAll('.line.target').length;")) > 0) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if ((await session.execute("return document.querySelectorAll('.line.target').length;")) > 0) {
        throw new Error("blame view did not close");
      }
    });

    await step("graph code search finds the commit that added a string", async () => {
      await session.click(await session.findByText(".graph-toolbar .tool-btn", "Search"));
      const [box] = await session.waitFor('input[aria-label="Search commits"]');
      await session.click(await session.findByText('.graph-toolbar [role="radio"]', "Code"));
      await session.type(box, "from the e2e test");
      await session.type(box, "\uE007"); // Enter
      await session.waitFor(".graph-toolbar .count", { pred: (t) => t.some((x) => /^1 (of 1|commit)$/.test(x)) });
      const hits = await session.execute("return document.querySelectorAll('.commit-row.search-match').length;");
      if (hits !== 1) throw new Error(`expected 1 highlighted commit, found ${hits}`);
      await session.type(box, "\uE00C"); // Escape closes the search
      await session.waitFor(".graph-toolbar .tool-btn");
    });

    await step("a 40k-row diff renders windowed and search reaches its last line", async () => {
      const rows = await session.waitFor(".file-item", { pred: (t) => t.some((x) => x.includes("big.txt")) });
      const texts = await session.texts(".file-item");
      await session.click(rows[texts.findIndex((t) => t.includes("big.txt"))]);
      await session.waitFor(".diff-files tr.line", { timeout: 60_000 });
      const domRows = await session.execute("return document.querySelectorAll('.diff-files tr.line').length;");
      if (!(domRows > 0 && domRows < 1500)) throw new Error(`expected a windowed diff, found ${domRows} rendered rows`);

      await session.click(await session.find('button[aria-label="Find in diff"]'));
      const [box] = await session.waitFor('input[aria-label="Find in diff"]');
      await session.type(box, "needle-at-the-end");
      await session.waitFor(".match-count", { pred: (t) => t.some((x) => x.includes("1 of 1")), timeout: 20_000 });
      // The match is ~40k rows down: its row must have been brought into the window.
      await session.waitFor(".search-hit.search-active", { pred: (t) => t.some((x) => x.includes("needle")), timeout: 20_000 });
      const after = await session.execute("return document.querySelectorAll('.diff-files tr.line').length;");
      if (!(after < 1500)) throw new Error(`window grew to ${after} rows after jumping to the match`);
    });

    await step("a file with thousands of small hunks is collapsed behind Show anyway", async () => {
      const rows = await session.waitFor(".file-item", { pred: (t) => t.some((x) => x.includes("scattered.txt")) });
      const texts = await session.texts(".file-item");
      await session.click(rows[texts.findIndex((t) => t.includes("scattered.txt"))]);
      await session.waitFor(".binary-notice", { pred: (t) => t.some((x) => x.includes("Large diff")), timeout: 30_000 });
      const domRows = await session.execute("return document.querySelectorAll('.diff-files tr.line').length;");
      if (domRows !== 0) throw new Error(`collapsed diff still rendered ${domRows} rows`);
    });

    await step("clone from URL opens the clone in a new tab", async () => {
      await session.click(await session.find('button[aria-label="Home"]'));
      await session.click(await session.findByText("button", "Clone from URL"));
      const [urlBox] = await session.waitFor('input[placeholder^="https://"]');
      await session.type(urlBox, `file://${repo.path}`);
      // Pre-filled from default_repo_dir; set it explicitly.
      const parent = await session.find('input[aria-label="Parent folder"]');
      await session.execute("arguments[0].value = ''; arguments[0].dispatchEvent(new Event('input', { bubbles: true }));", [{ "element-6066-11e4-a52e-4f735466cecf": parent }]);
      await session.type(parent, tmp);
      const name = await session.find('input[aria-label="Folder name"]');
      await session.execute("arguments[0].value = ''; arguments[0].dispatchEvent(new Event('input', { bubbles: true }));", [{ "element-6066-11e4-a52e-4f735466cecf": name }]);
      await session.type(name, "cloned");
      await session.click(await session.findByText("button[type=submit]", "Clone"));
      await session.waitFor(".tab .tab-name", { pred: (t) => t.includes("cloned"), timeout: 60_000 });
      await until(() => existsSync(join(tmp, "cloned", ".git")), "clone on disk");
      const head = execFileSync("git", ["log", "--format=%s", "-n", "1"], { cwd: join(tmp, "cloned"), env, encoding: "utf8" }).trim();
      if (head !== "add notes from e2e") throw new Error(`clone HEAD is ${JSON.stringify(head)}`);
    });

    await step("the + menu search finds a repository and Enter opens it", async () => {
      await session.click(await session.find('button[aria-label="Add repository"]'));
      const [box] = await session.waitFor('input[aria-label="Search repositories"]');
      const focused = await session.execute("return document.activeElement?.getAttribute('aria-label');");
      if (focused !== "Search repositories") throw new Error(`search box not focused (${focused})`);
      await session.type(box, "extra");
      await session.waitFor(".tab-menu-item-selected", { pred: (t) => t.some((x) => x.includes("extra-proj")) });
      await session.type(box, "\uE007"); // Enter
      await session.waitFor(".tab .tab-name", { pred: (t) => t.includes("extra-proj"), timeout: 30_000 });
    });

    await step("the dashboard shows every open repository and fetches them all", async () => {
      await session.click(await session.find('button[aria-label="Home"]'));
      await session.click(await session.findByText(".groups .link-btn", "Dashboard"));
      await session.waitFor(".dash tbody tr", { pred: (t) => ["repo", "cloned", "extra-proj"].every((n) => t.some((x) => x.includes(n))) });
      // The clone tracks origin; the others have no upstream.
      const rows = await session.texts(".dash tbody tr");
      const cloned = rows.find((x) => x.includes("cloned")) ?? "";
      if (!cloned.includes("main") || !cloned.includes("✓")) throw new Error(`unexpected clone row: ${JSON.stringify(cloned)}`);
      await app.accessible("dashboard");
      await session.click(await session.findByText(".dash .btn", "Fetch all"));
      await session.waitFor(".dash td.status", { pred: (t) => t.filter((x) => x === "Fetched").length >= 3, timeout: 60_000 });
      await session.execute(
        "document.querySelector('[role=dialog]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));",
      );
    });
  },
});
