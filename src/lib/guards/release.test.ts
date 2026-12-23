import { describe, expect, it } from "vitest";
// @ts-expect-error -- Node built-in: tests run in Node, the app tsconfig has no Node types.
import { readFileSync } from "node:fs";

const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const version: string = JSON.parse(read("package.json")).version;

describe("release metadata", () => {
  it("has the same version everywhere", () => {
    expect(JSON.parse(read("src-tauri/tauri.conf.json")).version).toBe(version);
    expect(/^version = "([^"]+)"/m.exec(read("src-tauri/Cargo.toml"))?.[1]).toBe(version);
    expect(/name = "twig"\nversion = "([^"]+)"/.exec(read("src-tauri/Cargo.lock"))?.[1]).toBe(version);
    expect(JSON.parse(read("package-lock.json")).version).toBe(version);
  });

  it("lists the current version first in the store metadata", () => {
    const releases = Array.from(
      read("packaging/flatpak/dev.hoxton.Twig.metainfo.xml").matchAll(/<release version="([^"]+)" date="([^"]+)"/g),
    );
    expect(releases[0]?.[1], "add a <release> entry to the metainfo").toBe(version);
    const dates = releases.map((r) => r[2]);
    expect(dates.every((d) => /^\d{4}-\d\d-\d\d$/.test(d))).toBe(true);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});
