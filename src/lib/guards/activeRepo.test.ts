import { describe, expect, it } from "vitest";
import { checkActiveRepoUse } from "./activeRepo";
import { sourceFiles } from "./sources";

const kinds = (file: string, code: string) => checkActiveRepoUse(file, code).map((f) => f.kind);
const svelte = (code: string) => kinds("components/X.svelte", `<script lang="ts">\n${code}\n</script>\n<p>x</p>`);

describe("active repository guard", () => {
  it("reports reads after an await, also through $derived", () => {
    expect(svelte(`async function f() { await x(); g($activeRepoPath); }`)).toEqual(["after-await"]);
    expect(svelte(`const repoPath = $derived($activeRepoPath); async function f() { await x(repoPath); g(repoPath); }`)).toEqual(["after-await"]);
    expect(svelte(`async function f() { await x(); list.map(() => g(get(activeRepoPath))); }`)).toEqual(["after-await"]);
  });

  it("accepts a path captured first, comparisons and switching tabs", () => {
    expect(svelte(`async function f() { const path = $activeRepoPath; await x(path); g(path); }`)).toEqual([]);
    expect(svelte(`async function f(path) { await x(path); if ($activeRepoPath === path) g(); }`)).toEqual([]);
    expect(svelte(`async function f(path) { await x(path); $activeRepoPath = path; }`)).toEqual([]);
    expect(svelte(`const repoPath = $derived($activeRepoPath); async function f(repoPath) { await x(); g(repoPath); }`)).toEqual([]);
    expect(svelte(`async function f() { await x($activeRepoPath); }`)).toEqual([]);
  });

  it("reports state of the active repository read after an await", () => {
    expect(svelte(`async function f(p) { await x(p); g($operationState); }`)).toEqual(["state-after-await"]);
    expect(svelte(`async function f(p) { const st = $operationState; await x(p); g(st); }`)).toEqual([]);
    const checked = `async function f(p) {\n await x(p);\n if ($activeRepoPath !== p) return;\n // active-repo-ok: checked above\n g($branches);\n}`;
    expect(svelte(checked)).toEqual([]);
    expect(svelte(checked.replace(": checked above", ""))).toEqual(["state-after-await"]);
  });

  it("reports silent fallbacks to the active repository", () => {
    expect(svelte(`function f(path = $activeRepoPath) {}`)).toEqual(["fallback"]);
    expect(kinds("lib/stores/tags.ts", `const f = (p?: string) => g(p ?? get(activeRepoPath));`)).toEqual(["fallback"]);
  });

  it("reports action modules that look at the active repository", () => {
    const code = `import { activeRepoPath } from "./stores/repos";`;
    expect(kinds("lib/commitActions.ts", code)).toEqual(["import"]);
    expect(kinds("lib/stores/repos.ts", code)).toEqual([]);
  });

  it("finds nothing in the app", () => {
    const found = sourceFiles().flatMap(({ file, source }) =>
      checkActiveRepoUse(file, source).map((f) => `${file}:${f.line} [${f.kind}] ${f.text}`),
    );
    expect(found).toEqual([]);
  });
});
