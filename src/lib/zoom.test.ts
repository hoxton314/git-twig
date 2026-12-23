import { describe, expect, it } from "vitest";
import { ZOOM_LEVELS, stepZoom, validZoom } from "./zoom";

describe("interface zoom", () => {
  it("steps through the levels and stops at both ends", () => {
    let z = 100;
    const seen = [z];
    for (let i = 0; i < ZOOM_LEVELS.length; i++) seen.push((z = stepZoom(z, 1)));
    expect(seen.slice(0, 6)).toEqual([100, 110, 125, 150, 175, 200]);
    expect(z).toBe(200);
    for (let i = 0; i < ZOOM_LEVELS.length; i++) z = stepZoom(z, -1);
    expect(z).toBe(80);
  });

  it("continues from a value between two levels", () => {
    expect(stepZoom(115, 1)).toBe(125);
    expect(stepZoom(115, -1)).toBe(110);
  });

  it("never makes the interface unusable, whatever the settings file says", () => {
    expect(validZoom(5)).toBe(80);
    expect(validZoom(9000)).toBe(200);
    for (const bad of [undefined, null, "x", NaN, 0, -100]) expect(validZoom(bad)).toBe(100);
    expect(validZoom("150")).toBe(150);
  });

  it("reaches 200%, the size WCAG 1.4.4 asks for", () => {
    expect(Math.max(...ZOOM_LEVELS)).toBeGreaterThanOrEqual(200);
  });
});
