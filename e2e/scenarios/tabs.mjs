// Two repositories open: work started in one tab must never touch the other.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assert, assertEqual, scenario, sleep, until } from "../harness.mjs";

let alpha, beta;

await scenario("Tabs", {
  setup(world) {
    [alpha, beta] = ["alpha", "beta"].map((name) => {
      const r = world.repo(name);
      r.commit(`${name} base`, { "file.txt": `${name}\n`, "same.txt": "same\n" });
      return r;
    });
    // Slow enough to switch tabs while the commit is running.
    alpha.hook("pre-commit", "sleep 1.5");
    alpha.write("file.txt", "alpha edited\n");
    beta.write("file.txt", "beta edited\n");
    alpha.git("add", "file.txt");
    return [alpha, beta];
  },

  async test(app, step) {
    await step("a commit finishing in a background tab stays there", async () => {
      await app.sees(".commit-row .summary", "alpha base");
      await app.fill('textarea[aria-label="Commit message"]', "alpha commit");
      await app.click(".commit-btn");
      await app.tab("beta");
      await app.sees(".commit-row .summary", "beta base");
      await until(() => alpha.log()[0] === "alpha commit", "the commit in alpha");
      await sleep(500);
      const rows = await app.s.texts(".commit-row .summary");
      assert(rows.every((t) => !t.includes("alpha")), `alpha's history shows in beta: ${JSON.stringify(rows)}`);
      assertEqual(beta.log(), ["beta base"], "beta history");
      assertEqual(beta.status(), [" M file.txt"], "beta status");
      await app.tab("alpha");
      await app.sees(".commit-row .summary", "alpha commit");
    });

    await step("quick tab switching ends on the right repository", async () => {
      for (const name of ["beta", "alpha", "beta", "alpha", "beta"]) await app.click(".tab .tab-name", name);
      await app.sees(".commit-row .summary", "beta base");
      await sleep(500);
      const rows = await app.s.texts(".commit-row .summary");
      assert(!rows.some((t) => t.includes("alpha")), `mixed history: ${JSON.stringify(rows)}`);
      await app.sees(".file-item", "file.txt");
    });

    await step("a stash belongs to the tab it was made in", async () => {
      if ((await app.js("return document.querySelector('.stash-section .section-header').getAttribute('aria-expanded');")) !== "true")
        await app.click(".stash-section .section-header");
      await app.fill(".stash-input", "beta stash");
      await app.click(".stash-push-btn");
      await app.sees(".stash-item .stash-msg", "beta stash");
      assertEqual(beta.status(), [], "beta status after stashing");
      await app.tab("alpha");
      await app.sees(".stash-item", "beta stash", { gone: true });
      await app.tab("beta");
      await app.sees(".stash-item .stash-msg", "beta stash");
      await app.click('.stash-action-btn[title^="Pop"]');
      // Not from the files: git restores them first and drops the entry later.
      await app.toast("Stash popped");
      assertEqual(beta.git("stash", "list").trim(), "", "beta stash list");
      assertEqual(beta.status(), [" M file.txt"], "beta status after popping");
      await app.sees(".stash-item", "beta stash", { gone: true });
    });

    await step("an operation in one tab has no banner in the other", async () => {
      beta.git("stash", "-q");
      beta.git("checkout", "-q", "-b", "side");
      beta.commit("side", { "same.txt": "side\n" });
      beta.git("checkout", "-q", "main");
      beta.commit("main", { "same.txt": "main\n" });
      beta.tryGit("merge", "side");
      await app.refocus();
      await app.sees(".op-banner .op-title", "Merge");
      await app.tab("alpha");
      await app.sees(".op-banner", "", { gone: true });
      // Ctrl+… operation shortcuts and the palette act on alpha, which has none.
      await app.action("Abort merge");
      await app.toast("No merge");
      assert(existsSync(join(beta.path, ".git", "MERGE_HEAD")), "beta's merge was aborted from alpha");
      await app.tab("beta");
      await app.sees(".op-banner .op-title", "Merge");
      await app.click(".op-banner .op-btn", "Abort");
      await until(() => !existsSync(join(beta.path, ".git", "MERGE_HEAD")), "beta's merge to be aborted");
      assertEqual(readFileSync(join(beta.path, "same.txt"), "utf8"), "main\n", "same.txt after the abort");
    });

    await step("closing a tab leaves the repository alone and keeps the other", async () => {
      await app.key("Ctrl+W");
      await app.sees(".tab .tab-name", "beta", { gone: true });
      await app.sees(".commit-row .summary", "alpha commit");
      assert(existsSync(join(beta.path, ".git")), "beta is gone from disk");
    });
  },
});
