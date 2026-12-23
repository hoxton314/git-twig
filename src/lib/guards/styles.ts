/**
 * Static check of styles for three accessibility mistakes that are easy to
 * make and hard to see:
 *
 * - `outline: none` hides where the keyboard focus is. Allowed when a comment
 *   on the same line says what shows it instead: "focus: <what>".
 * - The accent and lane colours are for fills and graph lines and are too
 *   faint as text. Text uses the `--ink-*` variant. A comment "text: <why>"
 *   on the line allows an exception.
 * - `.btn:hover { background: … }` also applies to `.btn.primary` and beats its
 *   background, so the text made for the accent colour ends up on a surface it
 *   can't be read on. Such a variant needs a `:hover` background of its own.
 */
export interface StyleFinding {
  line: number;
  kind: "focus-ring" | "fill-as-text" | "hover-hides-text";
  text: string;
}

const NO_OUTLINE = /(?<![\w-])outline(?:-width|-style)?\s*:\s*(?:none|0(?:px)?)\s*(?:!important\s*)?[;}"]/;
const FILL_AS_TEXT = /(?<![\w-])color\s*:\s*var\(\s*--color-(?:accent(?:-secondary)?|lane-\d)\s*[,)]/;
const reason = (line: string, word: string) => new RegExp(`/\\*\\s*${word}:\\s*[^\\s*]`).test(line);

interface Rule {
  selector: string;
  body: string;
  line: number;
}

/** Every `selector { … }` of the innermost level, one entry per selector of a list. */
function rules(css: string): Rule[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  return Array.from(plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)).flatMap((m) =>
    m[1].split(",").map((selector) => ({
      selector: selector.trim(),
      body: m[2],
      line: plain.slice(0, m.index + m[1].length).split("\n").length,
    })),
  );
}

const BACKGROUND = /(?<![\w-])background(?:-color)?\s*:/;
const ON_ACCENT = /(?<![\w-])color\s*:\s*var\(\s*--color-on-accent/;

/** Classes, attributes and pseudo-classes; `:not()` itself counts for nothing. */
const weight = (selector: string) => (selector.replace(/:not\b/g, "").match(/[.[]|(?<!:):(?!:)/g) ?? []).length;

function hiddenOnHover(all: Rule[]): Rule[] {
  const hoverOf = (selector: string) =>
    all.filter((r) => r.selector.startsWith(`${selector}:hover`) && !/\s/.test(r.selector) && BACKGROUND.test(r.body));
  return all.filter((r) => {
    const variant = /^(\.[\w-]+)\.[\w-]+$/.exec(r.selector);
    if (!variant || !ON_ACCENT.test(r.body) || hoverOf(r.selector).length > 0) return false;
    return hoverOf(variant[1]).some(
      (h) => weight(h.selector) > weight(r.selector) || (weight(h.selector) === weight(r.selector) && h.line > r.line),
    );
  });
}

export function checkStyles(_file: string, source: string): StyleFinding[] {
  const out: StyleFinding[] = [];
  source.split("\n").forEach((text, i) => {
    if (NO_OUTLINE.test(text) && !reason(text, "focus")) out.push({ line: i + 1, kind: "focus-ring", text: text.trim() });
    if (FILL_AS_TEXT.test(text) && !reason(text, "text")) out.push({ line: i + 1, kind: "fill-as-text", text: text.trim() });
  });
  const start = source.indexOf("<style");
  const offset = start < 0 ? 0 : source.slice(0, start).split("\n").length - 1;
  for (const r of hiddenOnHover(rules(start < 0 ? "" : source.slice(source.indexOf(">", start) + 1)))) {
    out.push({ line: offset + r.line, kind: "hover-hides-text", text: r.selector });
  }
  return out;
}
