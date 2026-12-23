import { describe, expect, it } from "vitest";
import { movedIndex, resizedValue, treeMove } from "./keys";

describe("movedIndex", () => {
  it("moves by the arrow keys of its orientation and stops at the ends", () => {
    expect(movedIndex("ArrowDown", 0, 3, "vertical")).toBe(1);
    expect(movedIndex("ArrowDown", 2, 3, "vertical")).toBe(2);
    expect(movedIndex("ArrowUp", 0, 3, "vertical")).toBe(0);
    expect(movedIndex("ArrowRight", 0, 3, "horizontal")).toBe(1);
    expect(movedIndex("ArrowLeft", 1, 3, "horizontal")).toBe(0);
    expect(movedIndex("Home", 2, 3, "vertical")).toBe(0);
    expect(movedIndex("End", 0, 3, "horizontal")).toBe(2);
  });

  it("leaves other keys alone", () => {
    expect(movedIndex("ArrowRight", 0, 3, "vertical")).toBeNull();
    expect(movedIndex("ArrowDown", 0, 3, "horizontal")).toBeNull();
    expect(movedIndex("a", 0, 3, "vertical")).toBeNull();
    expect(movedIndex("ArrowDown", 0, 0, "vertical")).toBeNull();
  });
});

describe("treeMove", () => {
  const rows = [
    { level: 1, expanded: true },
    { level: 2 },
    { level: 2, expanded: false },
    { level: 1 },
  ];

  it("opens a closed row, then goes to its first child", () => {
    expect(treeMove("ArrowRight", 2, rows)).toEqual({ kind: "expand" });
    expect(treeMove("ArrowRight", 0, rows)).toEqual({ kind: "focus", index: 1 });
    expect(treeMove("ArrowRight", 1, rows)).toBeNull();
  });

  it("closes an open row, else goes to the parent", () => {
    expect(treeMove("ArrowLeft", 0, rows)).toEqual({ kind: "collapse" });
    expect(treeMove("ArrowLeft", 2, rows)).toEqual({ kind: "focus", index: 0 });
    expect(treeMove("ArrowLeft", 3, rows)).toBeNull();
  });

  it("does not step into an open row that has no children", () => {
    expect(treeMove("ArrowRight", 0, [{ level: 1, expanded: true }, { level: 1 }])).toBeNull();
  });
});

describe("resizedValue", () => {
  const range = { min: 100, max: 300, step: 10 };

  it("grows and shrinks by the arrow keys, within the limits", () => {
    expect(resizedValue("ArrowRight", 200, "ArrowRight", range)).toBe(210);
    expect(resizedValue("ArrowLeft", 200, "ArrowRight", range)).toBe(190);
    // A panel on the right grows to the left.
    expect(resizedValue("ArrowLeft", 200, "ArrowLeft", range)).toBe(210);
    expect(resizedValue("ArrowUp", 295, "ArrowUp", range)).toBe(300);
    expect(resizedValue("PageDown", 120, "ArrowUp", range)).toBe(100);
    expect(resizedValue("Home", 200, "ArrowUp", range)).toBe(100);
    expect(resizedValue("End", 200, "ArrowUp", range)).toBe(300);
  });

  it("leaves other keys alone", () => {
    expect(resizedValue("ArrowUp", 200, "ArrowRight", range)).toBeNull();
    expect(resizedValue("Enter", 200, "ArrowRight", range)).toBeNull();
  });
});
