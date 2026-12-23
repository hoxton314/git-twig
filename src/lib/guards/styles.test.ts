import { describe, expect, it } from "vitest";
// @ts-expect-error -- Node built-in: tests run in Node, the app tsconfig has no Node types.
import { readFileSync } from "node:fs";
import { checkStyles } from "./styles";
import { sourceFiles } from "./sources";

const kinds = (css: string) => checkStyles("components/X.svelte", `<p>x</p>\n<style>\n${css}\n</style>`).map((f) => f.kind);

describe("style guard", () => {
  it("reports a removed focus ring unless the line says what replaces it", () => {
    expect(kinds(".a { outline: none; }")).toEqual(["focus-ring"]);
    expect(kinds(".a { outline: 0; }")).toEqual(["focus-ring"]);
    expect(kinds(".a { outline-width: 0; }")).toEqual(["focus-ring"]);
    expect(kinds(".a { outline: none; /* focus: */ }")).toEqual(["focus-ring"]);
    expect(kinds(".a { outline: none; /* focus: the border of .box */ }")).toEqual([]);
    expect(kinds(".a { outline: 2px solid var(--ink-accent); }")).toEqual([]);
  });

  it("reports fill colours used as text", () => {
    expect(kinds(".a { color: var(--color-accent); }")).toEqual(["fill-as-text"]);
    expect(kinds(".a { color: var(--color-accent-secondary); }")).toEqual(["fill-as-text"]);
    expect(kinds(".a { color: var(--color-lane-3); }")).toEqual(["fill-as-text"]);
    expect(kinds(".a { color: var(--color-lane-3, red); }")).toEqual(["fill-as-text"]);
    expect(kinds(".a { background-color: var(--color-lane-3); border-color: var(--color-accent); }")).toEqual([]);
    expect(kinds(".a { color: var(--ink-lane-3); }")).toEqual([]);
    expect(kinds(".a { color: var(--color-lane-3); /* text: decorative dot */ }")).toEqual([]);
    expect(checkStyles("components/X.svelte", `<p style="color: var(--color-lane-1)">x</p>`).map((f) => f.kind)).toEqual(["fill-as-text"]);
  });

  it("reports accent buttons that lose their background on hover", () => {
    const base = ".btn:hover:not(:disabled) { background: var(--color-surface); }\n";
    const primary = ".btn.primary { background: var(--color-accent); color: var(--color-on-accent); }\n";
    expect(kinds(base + primary)).toEqual(["hover-hides-text"]);
    expect(kinds(base + primary + ".btn.primary:hover { filter: brightness(1.1); }")).toEqual(["hover-hides-text"]);
    expect(kinds(base + primary + ".btn.primary:hover { background: var(--color-accent); }")).toEqual([]);
    expect(kinds(primary)).toEqual([]);
    // Equally specific rules: the later one wins.
    const plain = ".btn:hover { background: var(--color-surface); }\n";
    expect(kinds(plain + primary)).toEqual([]);
    expect(kinds(primary + plain)).toEqual(["hover-hides-text"]);
    expect(checkStyles("components/X.svelte", `<p>x</p>\n<style>\n${base}${primary}</style>`)[0].line).toBe(4);
  });

  it("finds nothing in the app", () => {
    const appCss: string = readFileSync(new URL("../../app.css", import.meta.url), "utf8");
    const files = [...sourceFiles().filter((f) => f.file.endsWith(".svelte")), { file: "app.css", source: appCss }];
    expect(files.length).toBeGreaterThan(50);
    const found = files.flatMap(({ file, source }) => checkStyles(file, source).map((f) => `${file}:${f.line} [${f.kind}] ${f.text}`));
    expect(found).toEqual([]);
  });
});
