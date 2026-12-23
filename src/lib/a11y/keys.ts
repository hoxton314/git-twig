/**
 * Pure keyboard logic behind the focus helpers (roving focus, resize
 * handles), kept apart from the DOM so it can be unit-tested.
 */

export type Orientation = "vertical" | "horizontal";

/**
 * Item to move to for a key press in a list of `count` items, or null when
 * the key does not move inside it. The ends stop (no wrap-around), so holding
 * an arrow key can't silently start over.
 */
export function movedIndex(key: string, index: number, count: number, orientation: Orientation): number | null {
  if (count === 0) return null;
  const [back, forward] = orientation === "vertical" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  if (key === back) return Math.max(0, index - 1);
  if (key === forward) return Math.min(count - 1, index + 1);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

export type TreeMove = { kind: "expand" | "collapse" } | { kind: "focus"; index: number };

export interface TreeRow {
  /** 1-based depth. */
  level: number;
  /** Undefined for rows that can't be expanded. */
  expanded?: boolean;
}

/**
 * Left/Right in a tree: open or close the row, else go to its first child or
 * its parent. Null when there is nowhere to go.
 */
export function treeMove(key: string, index: number, rows: TreeRow[]): TreeMove | null {
  const row = rows[index];
  if (!row) return null;
  if (key === "ArrowRight") {
    if (row.expanded === false) return { kind: "expand" };
    if (row.expanded && rows[index + 1]?.level > row.level) return { kind: "focus", index: index + 1 };
    return null;
  }
  if (key === "ArrowLeft") {
    if (row.expanded) return { kind: "collapse" };
    for (let i = index - 1; i >= 0; i--) if (rows[i].level < row.level) return { kind: "focus", index: i };
  }
  return null;
}

export interface Range {
  min: number;
  max: number;
  step: number;
}

/**
 * New value of a resize handle for a key press, or null when the key does not
 * move it. `grows` is the arrow key that makes the panel larger; Page
 * Up/Down move by five steps, Home/End go to the smallest/largest size.
 */
export function resizedValue(key: string, value: number, grows: string, { min, max, step }: Range): number | null {
  const shrinks = { ArrowLeft: "ArrowRight", ArrowRight: "ArrowLeft", ArrowUp: "ArrowDown", ArrowDown: "ArrowUp" }[grows];
  const next =
    key === grows ? value + step
    : key === shrinks ? value - step
    : key === "PageUp" ? value + step * 5
    : key === "PageDown" ? value - step * 5
    : key === "Home" ? min
    : key === "End" ? max
    : null;
  return next === null ? null : Math.min(max, Math.max(min, next));
}
