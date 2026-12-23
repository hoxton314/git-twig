// Conflicts of a merge, a rebase and a cherry-pick: resolving, continuing, aborting.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assert, assertEqual, scenario, until } from "../harness.mjs";

let repo;
const read = (file) => readFileSync(join(repo.path, file), "utf8");
const inMerge = () => existsSync(join(repo.path, ".git", "MERGE_HEAD"));
const TEXT = "top\nmiddle\nbottom\n";

await scenario("Conflicts", {
  setup(world) {
    repo = world.repo("repo");
    repo.commit("base", { "a.txt": TEXT, "b.txt": "b\n", "crlf.txt": "one\r\ntwo\r\nthree\r\n" });
    repo.git("checkout", "-q", "-b", "feature");
    repo.commit("feature change", { "a.txt": TEXT.replace("middle", "theirs"), "b.txt": "b theirs\n", "crlf.txt": "one\r\nTHEIRS\r\nthree\r\n" });
    repo.git("checkout", "-q", "main");
    repo.commit("main change", { "a.txt": TEXT.replace("middle", "ours"), "b.txt": "b ours\n", "crlf.txt": "one\r\nOURS\r\nthree\r\n" });
    return [repo];
  },

  async test(app, step) {
    const startMerge = async () => {
      await app.menu(".branch-item", "feature", "Merge");
      await app.click('[aria-modal="true"] button', "Merge");
      await until(inMerge, "the merge to stop");
    };
    const resolve = async (file, choice) => {
      await app.click(".conflict-row", file);
      await app.sees(".modal-title", file);
      await app.click(".block .chip", choice);
      await app.sees(".block .badge", "resolved");
      await app.click(".resolver .footer .btn.primary");
    };

    await step("a conflicting merge shows the banner with its files", async () => {
      await app.sees(".commit-row .summary", "main change");
      await startMerge();
      await app.sees(".op-banner .op-title", "Merge");
      for (const f of ["a.txt", "b.txt", "crlf.txt"]) await app.sees(".conflict-row .path", f);
      await app.accessible("conflict banner");
    });

    await step("abort puts everything back", async () => {
      await app.click(".op-banner .op-btn", "Abort");
      await until(() => !inMerge(), "the merge to be aborted");
      await app.sees(".op-banner", "", { gone: true });
      assertEqual(repo.status(), [], "status after abort");
      assertEqual(read("a.txt"), TEXT.replace("middle", "ours"), "a.txt after abort");
    });

    await step("the resolver writes exactly the chosen side and keeps line endings", async () => {
      await startMerge();
      await resolve("a.txt", "Both");
      await until(() => !repo.git("ls-files", "-u").includes("a.txt"), "a.txt to be staged");
      assertEqual(read("a.txt"), TEXT.replace("middle", "ours\ntheirs"), "a.txt");
      // The resolver goes on to the next conflicted file by itself.
      await app.sees(".modal-title", "b.txt");
      await app.accessible("conflict resolver");
      await app.click(".resolver .footer .btn", "Take theirs");
      await app.sees(".modal-title", "crlf.txt");
      assertEqual(read("b.txt"), "b theirs\n", "b.txt");
      await app.click(".block .chip", "Use theirs");
      await app.click(".resolver .footer .btn.primary");
      await app.noDialog();
      assertEqual(read("crlf.txt"), "one\r\nTHEIRS\r\nthree\r\n", "crlf.txt");
    });

    await step("a hook refusing the merge commit keeps the edited message", async () => {
      repo.hook("commit-msg", "echo refused by the hook >&2; exit 1");
      await app.click(".op-banner .op-btn", "Continue");
      await app.fill('.modal-body textarea[aria-label="Commit message"]', "merge feature, by e2e");
      await app.click(".modal-body .btn.primary");
      await app.toast("refused by the hook");
      assert(inMerge(), "the merge is gone after a refused commit");
      const value = await app.js("return document.querySelector('.modal-body textarea')?.value;");
      assertEqual(value, "merge feature, by e2e", "message in the dialog");
      repo.hook("commit-msg", "exit 0");
      await app.click(".modal-body .btn.primary");
      await until(() => !inMerge(), "the merge to finish");
      await app.noDialog();
      await app.sees(".commit-row .summary", "merge feature, by e2e");
      assertEqual(repo.git("rev-list", "--parents", "-n1", "HEAD").trim().split(" ").length, 3, "commit and its parents");
      assertEqual(repo.status(), [], "status after the merge");
    });

    await step("a rebase stops at the conflict and Skip drops the commit", async () => {
      repo.git("checkout", "-q", "-B", "topic", "HEAD~1");
      repo.commit("topic one", { "a.txt": TEXT.replace("middle", "topic") });
      repo.commit("topic two", { "c.txt": "c\n" });
      await app.refocus();
      await app.sees(".commit-row .summary", "topic two");
      await app.menu(".branch-item", "main", "Rebase");
      await app.sees(".op-banner .op-title", "Rebasing");
      await app.sees(".conflict-row .path", "a.txt");
      await app.click(".op-banner .op-btn", "Skip");
      await app.sees(".op-banner", "", { gone: true });
      assertEqual(repo.log("main..topic"), ["topic two"], "commits left after the skip");
      assertEqual(repo.git("branch", "--show-current").trim(), "topic", "branch after the rebase");
    });
  },
});
