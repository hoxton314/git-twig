// Pull and push against a real remote, with local changes in the way.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertEqual, scenario, until } from "../harness.mjs";

let repo, other;
const read = (file) => readFileSync(join(repo.path, file), "utf8");
/** Someone else pushes to the remote. */
const push = (message, files) => {
  other.git("pull", "-q", "--rebase");
  other.commit(message, files);
  other.git("push", "-q");
};

await scenario("Sync", {
  setup(world) {
    const remote = world.bare("remote.git");
    other = world.clone(remote, "other");
    other.commit("base", { "shared.txt": "1\n2\n3\n4\n5\n6\n7\n8\n", "mine.txt": "mine\n" });
    other.git("push", "-q", "-u", "origin", "main");
    repo = world.clone(remote, "repo");
    return [repo];
  },

  async test(app, step) {
    await step("pull keeps local changes, staged and not", async () => {
      await app.sees(".commit-row .summary", "base");
      repo.write("mine.txt", "mine, edited\n");
      repo.write("staged.txt", "staged\n");
      repo.git("add", "staged.txt");
      push("remote one", { "shared.txt": "1!\n2\n3\n4\n5\n6\n7\n8\n" });
      await app.key("Ctrl+Shift+L");
      await app.sees(".commit-row .summary", "remote one");
      assertEqual(read("shared.txt").split("\n")[0], "1!", "pulled line");
      assertEqual(repo.status().sort(), [" M mine.txt", "A  staged.txt"], "local changes after the pull");
      assertEqual(repo.git("stash", "list").trim(), "", "stash after the pull");
    });

    await step("pull with overlapping changes conflicts and loses nothing", async () => {
      repo.write("shared.txt", "1!\n2\n3\n4\n5\n6\n7\nlocal\n");
      push("remote two", { "shared.txt": "1!\n2\n3\n4\n5\n6\n7\nremote\n" });
      await app.key("Ctrl+Shift+L");
      await app.sees(".toast", "stash");
      await app.sees(".commit-row .summary", "remote two");
      const text = read("shared.txt");
      for (const side of ["local", "remote"]) assertEqual(text.includes(`\n${side}\n`), true, `shared.txt has "${side}"`);
      // The original changes also stay in the stash until the user drops them.
      assertEqual(repo.git("stash", "show", "-p").includes("+local"), true, "stash holds the local change");
      assertEqual(read("mine.txt"), "mine, edited\n", "unrelated change");
      repo.git("reset", "-q", "--hard");
      repo.git("stash", "drop", "-q");
    });

    await step("commit and push reach the remote", async () => {
      repo.write("pushed.txt", "x\n");
      repo.git("add", "-A");
      await app.refocus();
      await app.fill('textarea[aria-label="Commit message"]', "from the app");
      await app.click(".commit-btn");
      await app.sees(".commit-row .summary", "from the app");
      await app.key("Ctrl+Shift+P");
      await until(() => {
        other.git("fetch", "-q");
        return other.log("-n1", "origin/main")[0] === "from the app";
      }, "the push to arrive");
    });

    await step("a rejected push reports it and changes nothing", async () => {
      push("remote three", { "z.txt": "z\n" });
      repo.commit("local only", { "y.txt": "y\n" });
      await app.key("Ctrl+Shift+P");
      await app.toast("rejected");
      other.git("fetch", "-q");
      assertEqual(other.log("-n1", "origin/main"), ["remote three"], "remote after the rejected push");
      assertEqual(repo.log("-n1"), ["local only"], "local after the rejected push");
    });

    await step("a new branch is pushed with an upstream", async () => {
      repo.git("checkout", "-q", "-b", "topic/new");
      await app.refocus();
      await app.sees(".tab.active .tab-branch", "topic/new");
      await app.key("Ctrl+Shift+P");
      await until(() => repo.tryGit("rev-parse", "--abbrev-ref", "@{u}")?.trim() === "origin/topic/new", "the upstream");
    });
  },
});
