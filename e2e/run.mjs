// Runs the end-to-end scenarios against the real app via tauri-driver.
//
//   npm run tauri build -- --debug --no-bundle   # builds src-tauri/target/debug/twig
//   xvfb-run -a -s "-screen 0 1440x900x24" npm run test:e2e              # all scenarios
//   xvfb-run -a -s "-screen 0 1440x900x24" npm run test:e2e -- conflicts # some of them
//
// Needs tauri-driver and WebKitWebDriver on PATH (see AGENTS.md). Every
// scenario gets its own app, XDG dirs, git config and repositories, so a
// developer's real settings, session and repos are never touched.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "scenarios");
const all = readdirSync(dir).filter((f) => f.endsWith(".mjs")).map((f) => f.slice(0, -4)).sort();
const wanted = process.argv.slice(2);
const unknown = wanted.filter((w) => !all.includes(w));
if (unknown.length > 0) {
  console.error(`Unknown scenario: ${unknown.join(", ")}. Available: ${all.join(", ")}`);
  process.exit(2);
}

const failed = [];
for (const name of wanted.length > 0 ? wanted : all) {
  const { status } = spawnSync(process.execPath, [join(dir, `${name}.mjs`)], { stdio: "inherit" });
  if (status === 2) process.exit(2); // Missing binary or driver: the rest would fail alike.
  if (status !== 0) failed.push(name);
}
if (failed.length > 0) {
  console.error(`\nFailed: ${failed.join(", ")}`);
  process.exit(1);
}
