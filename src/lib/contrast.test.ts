/**
 * Contrast of the built-in themes (WCAG 2.2: text 4.5:1, focus rings and
 * icons 3:1), computed from the tokens in app.css.
 */
import { describe, expect, it } from "vitest";
// @ts-expect-error -- Node built-in: tests run in Node, the app tsconfig has no Node types.
import { readFileSync } from "node:fs";
import { alphaOf, contrast, toRgb } from "./themes";

type Rgb = [number, number, number];

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const appCss = read("../app.css").replace(/\/\*[\s\S]*?\*\//g, "");

/** Custom properties of every top-level block with this selector. */
function tokensOf(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (let at = appCss.indexOf(`${selector} {`); at !== -1; at = appCss.indexOf(`${selector} {`, at + 1)) {
    if (at > 0 && appCss[at - 1] !== "\n") continue;
    const body = appCss.slice(appCss.indexOf("{", at) + 1, appCss.indexOf("}", at));
    for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[name] = value.trim();
  }
  return out;
}

const dark = { ...tokensOf("@theme static"), ...tokensOf(":root") };
const themes: Record<string, Record<string, string>> = { dark, light: { ...dark, ...tokensOf('[data-theme="light"]') } };

const ACCENTS = [...read("../components/settings/AppearanceSettings.svelte").matchAll(/value: "(#[0-9a-f]{6})"/g)].map((m) => m[1]);

/** Resolve var(), color-mix(in srgb, a N%, b) and plain colours to [r, g, b, alpha]. */
function resolve(value: string, tokens: Record<string, string>): [...Rgb, number] {
  let v = value.trim();
  for (let i = 0; v.includes("var(") && i < 10; i++) {
    v = v.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
      if (!tokens[name]) throw new Error(`unknown token ${name}`);
      return tokens[name];
    });
  }
  const mix = v.match(/^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/);
  if (mix) {
    const [a, b] = [resolve(mix[1], tokens), resolve(mix[3], tokens)];
    const share = Number(mix[2]) / 100;
    return [0, 1, 2, 3].map((i) => a[i] * share + b[i] * (1 - share)) as [...Rgb, number];
  }
  const rgb = toRgb(v);
  if (!rgb) throw new Error(`cannot parse ${v}`);
  return [...rgb, alphaOf(v)];
}

const over = (top: [...Rgb, number], bottom: Rgb): Rgb =>
  [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])) as Rgb;
const css = (c: Rgb) => `rgb(${c.join(", ")})`;

/** Text on a stack of backgrounds (the first is the page, the rest tints on it). */
function ratio(tokens: Record<string, string>, text: string, ...backgrounds: string[]): number {
  let bg: Rgb = [0, 0, 0];
  for (const b of backgrounds) bg = over(resolve(b, tokens), bg);
  return contrast(css(over(resolve(text, tokens), bg)), css(bg))!;
}

/** A tint as the components write it: a colour mixed with transparent. */
const tint = (token: string, percent: number, tokens: Record<string, string>) => {
  const [r, g, b] = resolve(`var(${token})`, tokens);
  return `rgba(${r}, ${g}, ${b}, ${percent / 100})`;
};

const SURFACES = ["--color-bg", "--color-surface", "--color-surface-elevated"];
const LANES = [0, 1, 2, 3, 4, 5];
const SYNTAX = Object.keys(dark).filter((t) => t.startsWith("--color-syntax-"));

for (const [name, base] of Object.entries(themes)) {
  describe(`${name} theme`, () => {
    /** Collects every pair below its minimum, so a failure lists them all. */
    function check(pairs: [label: string, value: number, min: number][]) {
      expect(pairs.length).toBeGreaterThan(0);
      expect(pairs.filter(([, v, min]) => v < min).map(([label, v, min]) => `${label}: ${v.toFixed(2)} < ${min}`)).toEqual([]);
    }

    it("text and muted text are readable on every surface", () => {
      check(
        SURFACES.flatMap((s) =>
          ["--color-text-primary", "--color-text-muted"].map((t): [string, number, number] => [`${t} on ${s}`, ratio(base, `var(${t})`, `var(${s})`), 4.5]),
        ),
      );
    });

    it("accent text, focus rings and accent buttons work with every accent", () => {
      expect(ACCENTS).toHaveLength(7);
      check(
        ACCENTS.flatMap((accent) => {
          const t = { ...base, "--color-accent": accent };
          return [
            ...SURFACES.flatMap((s): [string, number, number][] => [
              [`ink on ${s} (${accent})`, ratio(t, "var(--ink-accent)", `var(${s})`), 4.5],
              [`ink on a selected row on ${s} (${accent})`, ratio(t, "var(--ink-accent)", `var(${s})`, tint("--color-accent", 14, t)), 4.5],
              [`muted on a selected row on ${s} (${accent})`, ratio(t, "var(--color-text-muted)", `var(${s})`, tint("--color-accent", 14, t)), 4.5],
            ]),
            [`on-accent (${accent})`, ratio(t, "var(--color-on-accent)", "var(--color-accent)"), 4.5] as [string, number, number],
          ];
        }),
      );
    });

    it("status and lane colours are readable as text, also on their own tint", () => {
      const inks: [string, string][] = [...LANES.map((i): [string, string] => [`--ink-lane-${i}`, `--color-lane-${i}`]), ["--ink-accent-secondary", "--color-accent-secondary"]];
      check(
        inks.flatMap(([ink, fill]) =>
          SURFACES.flatMap((s): [string, number, number][] => [
            [`${ink} on ${s}`, ratio(base, `var(${ink})`, `var(${s})`), 4.5],
            [`${ink} on its tint on ${s}`, ratio(base, `var(${ink})`, `var(${s})`, tint(fill, 14, base)), 4.5],
          ]),
        ),
      );
    });

    it("graph lines stand out from the background", () => {
      check(LANES.map((i) => [`lane ${i}`, ratio(base, `var(--color-lane-${i})`, "var(--color-bg)"), 3]));
    });

    it("code is readable on added, removed and changed text", () => {
      const lines: [string, string[]][] = [
        ["plain", ["var(--color-bg)"]],
        ...(["add", "del"] as const).flatMap((k): [string, string[]][] => [
          [k, ["var(--color-bg)", `var(--color-diff-${k}-bg)`]],
          [`${k} word`, ["var(--color-bg)", `var(--color-diff-${k}-bg)`, `var(--color-diff-${k}-word-bg)`]],
        ]),
      ];
      check([
        ...lines.flatMap(([label, bgs]) => SYNTAX.map((t): [string, number, number] => [`${t} on ${label}`, ratio(base, `var(${t})`, ...bgs), 4.5])),
        ...lines
          .filter(([label]) => label !== "plain")
          .map(([label, bgs]): [string, number, number] => [`diff text on ${label}`, ratio(base, `var(--color-diff-${label.slice(0, 3)}-text)`, ...bgs), 4.5]),
      ]);
    });
  });
}
