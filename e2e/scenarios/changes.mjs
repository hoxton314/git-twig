// The working tree: hunks and lines, unstaging, discarding, undoing a commit, reset.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assert, assertEqual, scenario, until } from "../harness.mjs";

let repo;
const read = (file) => readFileSync(join(repo.path, file), "utf8");
const numbered = (edit = {}) => Array.from({ length: 40 }, (_, i) => `${edit[i] ?? `line ${i}`}\n`).join("");

await scenario("Changes", {
  setup(world) {
    repo = world.repo("repo");
    repo.commit("base", { "code.txt": numbered(), "old name.txt": "moved\n", "zażółć.txt": "gęślą\n" });
    repo.write("code.txt", numbered({ 2: "first edit", 30: "second edit" }));
    repo.write("zażółć.txt", "jaźń\n");
    repo.write("new file.txt", "new\n");
    return [repo];
  },

  async test(app, step) {
    const stagedDiff = () => repo.git("diff", "--cached");

    await step("staging one hunk leaves the other", async () => {
      await app.click(".file-item", "code.txt");
      await app.sees(".hunk .content", "second edit");
      await app.click(".hunk .hunk-btn", "Stage hunk");
      await until(() => stagedDiff().includes("first edit"), "the hunk to be staged");
      assert(!stagedDiff().includes("second edit"), "the second hunk was staged too");
      assertEqual(read("code.txt"), numbered({ 2: "first edit", 30: "second edit" }), "code.txt on disk");
    });

    await step("names with spaces and non-ASCII letters stage and unstage", async () => {
      for (const name of ["zażółć.txt", "new file.txt"]) {
        await app.click(".file-item", name);
        const [stage] = await app.s.waitFor('.file-item.selected button[aria-label="Stage file"]');
        await app.s.click(stage);
        await until(() => repo.git("-c", "core.quotePath=false", "diff", "--cached", "--name-only").includes(name), `${name} staged`);
      }
      await app.sees(".file-item.selected", "new file.txt");
      const [unstage] = await app.s.waitFor('.file-item.selected button[aria-label="Unstage file"]');
      await app.s.click(unstage);
      await until(() => repo.status().includes('?? "new file.txt"'), "new file.txt unstaged");
      // Git is done before the list is: until it moves, the row still has the staged menu.
      await app.s.waitFor('.file-item.selected button[aria-label="Stage file"]');
      assertEqual(read("new file.txt"), "new\n", "new file.txt on disk");
    });

    await step("discarding asks git for exactly that file", async () => {
      await app.menu(".file-item", "new file.txt", "Delete");
      await until(() => !existsSync(join(repo.path, "new file.txt")), "the untracked file to be deleted");
      assertEqual(read("zażółć.txt"), "jaźń\n", "the staged file");
      assert(read("code.txt").includes("second edit"), "another file was discarded");
    });

    await step("amend and undo keep the work", async () => {
      await app.fill('textarea[aria-label="Commit message"]', "edits");
      await app.click(".commit-btn");
      await app.sees(".commit-row .summary", "edits");
      await until(() => repo.log()[0] === "edits", "the commit");
      assertEqual(repo.status(), [" M code.txt"], "status after the commit");
      await app.menu(".commit-row", "base", "Reset main here — soft");
      await until(() => repo.log().length === 1, "the soft reset");
      assert(stagedDiff().includes("first edit") && stagedDiff().includes("+jaźń"), "the soft reset lost staged changes");
      // The toast offers the way back.
      await app.click(".toast button", "Undo");
      await until(() => repo.log()[0] === "edits", "undo to restore the commit");
      assertEqual(repo.status(), [" M code.txt"], "status after undo");
    });

    await step("a branch checkout carries local changes along", async () => {
      repo.git("branch", "other");
      await app.refocus();
      await app.menu(".branch-item", "other", "Checkout");
      await app.sees(".tab.active .tab-branch", "other");
      assertEqual(repo.git("branch", "--show-current").trim(), "other", "current branch");
      assert(read("code.txt").includes("second edit"), "the checkout lost a local change");
    });
  },
});
