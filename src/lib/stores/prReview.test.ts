import { get } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DiffLine } from "../types/git";
import type { PrFile, PrThread } from "../types/hosting";

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
});

const review = await import("./prReview");

const line = (origin: string, old_lineno: number | null, new_lineno: number | null, content: string) =>
  ({ origin, old_lineno, new_lineno, content }) as DiffLine;

const file = (lines: DiffLine[], path = "a.ts"): PrFile =>
  ({ path, old_path: null, status: "modified", additions: 0, deletions: 0, patch_missing: false, hunks: [{ header: "@@", lines }] }) as unknown as PrFile;

const lines = [line(" ", 1, 1, "one\n"), line("-", 2, null, "two\n"), line("+", null, 2, "TWO\n"), line(" ", 3, 3, "three\n")];

beforeEach(() => {
  stored.clear();
  review.reviewDrafts.set({});
});

describe("drafts", () => {
  const add = (l: DiffLine, body: string) => {
    const c = review.lineComment(file(lines), l, body);
    review.updateDraft("pr", (d) => ({ ...d, comments: [...d.comments, c] }));
    return c;
  };

  it("are stored until empty", () => {
    add(lines[2], "hm");
    expect(JSON.parse(stored.get("twig.prReviews")!).pr.comments[0].body).toBe("hm");
    review.updateDraft("pr", () => ({ body: "", comments: [] }));
    expect(stored.get("twig.prReviews")).toBe("{}");
  });

  it("keep what was written while the review was being submitted", () => {
    add(lines[2], "sent");
    review.updateDraft("pr", (d) => ({ ...d, body: "summary" }));
    const sent = get(review.reviewDrafts).pr;
    add(lines[1], "late");
    review.clearSubmitted("pr", sent);
    const left = get(review.reviewDrafts).pr;
    expect(left.body).toBe("");
    expect(left.comments.map((c) => c.body)).toEqual(["late"]);
  });
});

describe("placing", () => {
  const thread = (over: Partial<PrThread>) => ({ id: "t", path: "a.ts", side: "new", line: 2, outdated: false, ...over }) as PrThread;

  it("puts threads on the line of their side", () => {
    const at = (t: PrThread) => lines.findIndex((l) => review.isOnLine(t, l));
    expect(at(thread({}))).toBe(2);
    expect(at(thread({ side: "old" }))).toBe(1);
    expect(at(thread({ side: "old", line: 3 }))).toBe(3);
  });

  it("separates threads without a line in the diff", () => {
    const threads = [
      thread({ id: "in" }),
      thread({ id: "outside", line: 90 }),
      thread({ id: "file", line: null }),
      thread({ id: "old", outdated: true }),
      thread({ id: "other", path: "b.ts" }),
    ];
    const { placed, loose } = review.placeThreads(file(lines), threads);
    expect(placed.map((t) => t.id)).toEqual(["in"]);
    expect(loose.map((t) => t.id)).toEqual(["outside", "file"]);
  });

  it("moves drafts along with their line", () => {
    const draft = review.lineComment(file(lines), lines[2], "x");
    const shifted = [line("+", null, 1, "zero\n"), line(" ", 1, 2, "one\n"), line("+", null, 3, "TWO\n")];
    const { comments, lost } = review.reanchor([draft], [file(shifted)]);
    expect(comments[0].new_line).toBe(3);
    expect(lost).toEqual([]);
  });

  it("does not guess between equal lines, but trusts an unchanged one", () => {
    const twice = [line("+", null, 5, "TWO\n"), line("+", null, 6, "TWO\n")];
    const draft = review.lineComment(file(lines), lines[2], "x");
    expect(review.reanchor([draft], [file(twice)]).lost).toEqual([draft]);
    expect(review.reanchor([{ ...draft, new_line: 6 }], [file(twice)]).comments[0].new_line).toBe(6);
  });

  it("turns text typed on a line that changed into a draft", () => {
    const keys = [lines[1], lines[2]].map((l) => review.boxKey("a.ts", l));
    const files = [file([line("+", null, 1, "zero\n"), line("-", 2, null, "two\n"), line("+", null, 3, "TWO\n")])];
    const { open, moved } = review.reopenBoxes(keys, files);
    expect(open).toEqual([keys[0]]);
    const { comments, lost } = review.reanchor(moved.map((k) => review.draftFromBox(k, "typed")), files);
    expect(comments).toMatchObject([{ path: "a.ts", new_line: 3, body: "typed" }]);
    expect(lost).toEqual([]);
  });

  it("loses drafts whose line or file is gone", () => {
    const draft = review.lineComment(file(lines), lines[1], "x");
    expect(review.reanchor([draft], [file([line("+", null, 2, "two\n")])]).lost).toHaveLength(1);
    expect(review.reanchor([draft], [file(lines, "b.ts")]).lost).toHaveLength(1);
  });
});
