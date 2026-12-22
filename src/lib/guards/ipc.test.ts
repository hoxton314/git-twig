import { describe, expect, it } from "vitest";
import { sourceFiles, type SourceFile } from "./sources";
import { invokeCalls, registeredCommands, rustCommands, rustShapes, tsShapes } from "./ipc";

const rust: SourceFile[] = Object.entries(
  import.meta.glob("../../../src-tauri/src/**/*.rs", { query: "?raw", import: "default", eager: true }) as Record<string, string>,
).map(([path, source]) => ({ file: path.replace("../../../src-tauri/src/", ""), source }));

const commands = new Map(rustCommands(rust).map((c) => [c.name, c]));
const calls = invokeCalls(sourceFiles());
const registered = registeredCommands(rust.find((f) => f.file === "lib.rs")?.source ?? "");

describe("the parsers", () => {
  it("read a command", () => {
    const source = `
#[tauri::command]
pub async fn do_it(app: tauri::AppHandle, state: State<'_, AppState>, repo_path: String, map: HashMap<String, u32>, rev: Option<String>) -> Result<(), E> {}`;
    const [cmd] = rustCommands([{ file: "a.rs", source }]);
    expect(cmd.name).toBe("do_it");
    expect([...cmd.args]).toEqual([["repoPath", false], ["map", false], ["rev", true]]);
  });

  it("read the fields that go over the wire", () => {
    const source = `
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct A {
    /// Text, with a comma.
    pub old_path: Option<String>,
    #[serde(rename = "type")]
    pub kind: Vec<(u32, String)>,
    #[serde(skip)]
    pub secret: String,
    #[serde(flatten)]
    pub result: CommandResult,
}
#[derive(Serialize)]
pub struct CommandResult { pub success: bool }`;
    expect([...rustShapes([{ file: "a.rs", source }])[0].fields]).toEqual([["success", false], ["oldPath", true], ["type", false]]);
    const [, b] = tsShapes([{ file: "a.ts", source: "interface P { p: string }\nexport interface B extends P { x?: number; y: string | null; z: number }" }]);
    expect([...b.fields]).toEqual([["p", false], ["x", true], ["y", true], ["z", false]]);
  });

  it("find the real thing", () => {
    expect(commands.size).toBeGreaterThan(100);
    expect(calls.length).toBeGreaterThan(100);
  });
});

describe("the IPC boundary", () => {
  it("registers every command exactly once", () => {
    expect([...registered].sort()).toEqual([...commands.keys()].sort());
  });

  it("is only crossed in src/lib/api", () => {
    expect(calls.filter((c) => !c.file.startsWith("lib/api/")).map((c) => c.file)).toEqual([]);
  });

  it("calls existing commands with their arguments", () => {
    const problems: string[] = [];
    for (const { file, name, args } of calls) {
      const cmd = commands.get(name);
      if (!cmd) problems.push(`${file}: no command ${name}`);
      else if (args === null) problems.push(`${file}: ${name} needs an object literal to be checkable`);
      else {
        for (const a of args) if (!cmd.args.has(a)) problems.push(`${file}: ${name} has no argument ${a}`);
        for (const [a] of cmd.args) if (!args.includes(a)) problems.push(`${file}: ${name} is called without ${a}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("leaves no command unused", () => {
    const used = new Set(calls.map((c) => c.name));
    expect([...commands.keys()].filter((c) => !used.has(c))).toEqual([]);
  });

  it("agrees on the fields of shared types", () => {
    const shapes = new Map(tsShapes(sourceFiles().filter((f) => f.file.startsWith("lib/types/"))).map((s) => [s.name, s]));
    const problems: string[] = [];
    let compared = 0;
    for (const { name, fields } of rustShapes(rust)) {
      const other = shapes.get(name);
      if (!other) continue;
      compared++;
      for (const [f, optional] of fields) {
        if (!other.fields.has(f)) problems.push(`${name}.${f} is missing in TypeScript`);
        else if (optional && !other.fields.get(f)) problems.push(`${name}.${f} can be null in Rust, not in TypeScript`);
      }
      for (const [f] of other.fields) if (!fields.has(f)) problems.push(`${name}.${f} does not exist in Rust`);
    }
    expect(problems).toEqual([]);
    expect(compared).toBeGreaterThan(40);
  });
});
