import { describe, expect, it } from "vitest";
import {
  parseConflicts,
  resolveSegment,
  restoreEol,
  serializeSegments,
  type ConflictSegment,
} from "./conflictMarkers";

const block = (...lines: string[]) => ["<<<<<<< HEAD", ...lines, ">>>>>>> topic"];
const conflicts = (text: string) =>
  parseConflicts(text).filter((s): s is ConflictSegment => s.kind === "conflict");

describe("parseConflicts", () => {
  it("splits a block into its sides and rebuilds it unchanged", () => {
    const text = ["a", ...block("ours", "||||||| base", "old", "=======", "theirs"), "z", ""].join("\n");
    const [c] = conflicts(text);
    expect(c).toMatchObject({ ours: ["ours"], base: ["old"], theirs: ["theirs"], ambiguous: false });
    expect(serializeSegments(parseConflicts(text))).toBe(text);
  });

  it("does not guess when a side contains a line of seven equals signs", () => {
    for (const lines of [
      ["Heading", "=======", "ours", "=======", "theirs"],
      ["ours", "=======", "Heading", "=======", "theirs"],
    ]) {
      const text = block(...lines).join("\n");
      const [c] = conflicts(text);
      expect(c.ambiguous).toBe(true);
      expect(resolveSegment(c, "ours").resolution).toBeNull();
      expect(serializeSegments(parseConflicts(text))).toBe(text);
    }
  });

  it("keeps an unterminated block as text", () => {
    expect(conflicts("<<<<<<< HEAD\nours\n")).toEqual([]);
  });
});

describe("restoreEol", () => {
  it("gives edited text its CRLF line endings back", () => {
    expect(restoreEol("a\nB\nnew\nc\n", "a\r\nb\r\nc\r\n")).toBe("a\r\nB\r\nnew\r\nc\r\n");
    expect(restoreEol("a\nend", "a\r\nb\r\n")).toBe("a\r\nend");
  });

  it("leaves unedited lines of a mixed file alone", () => {
    const mixed = "a\r\nb\nc\r\nd\r\n";
    expect(restoreEol(mixed.replaceAll("\r\n", "\n"), mixed)).toBe(mixed);
    expect(restoreEol("a\nb\nC\nd\n", mixed)).toBe("a\r\nb\nC\r\nd\r\n");
  });

  it("does nothing to an LF file", () => {
    expect(restoreEol("a\nb\n", "a\n")).toBe("a\nb\n");
  });
});
