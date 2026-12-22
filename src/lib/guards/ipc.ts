/**
 * Compares the Rust side of the IPC boundary with the TypeScript side: command
 * names, their arguments, and the fields of the types that cross it. Neither
 * compiler sees the other half, so a mismatch would only show up at runtime.
 */
import ts from "typescript";
import type { SourceFile } from "./sources";

export interface Command {
  name: string;
  /** Argument names as the frontend passes them (camelCase) → optional? */
  args: Map<string, boolean>;
}

export interface Shape {
  name: string;
  /** Field name on the wire → may be null or absent. */
  fields: Map<string, boolean>;
}

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** Rust source without `//` comments and its test module. */
function stripRust(source: string): string {
  return source.replace(/\n#\[cfg\(test\)\]\s*\n(pub(\(crate\))? )?mod \w+ \{[\s\S]*$/, "\n").replace(/\/\/.*$/gm, "");
}

/** Split at top-level commas. */
function splitList(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ("(<[{".includes(c)) depth++;
    else if (")]}".includes(c) || (c === ">" && text[i - 1] !== "-")) depth--;
    else if (c === "," && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** The text between the bracket at `open` and its partner. */
function bracketed(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if ("({[".includes(text[i])) depth++;
    else if (")}]".includes(text[i]) && --depth === 0) return text.slice(open + 1, i);
  }
  return "";
}

/** Types Tauri fills in itself; the frontend never passes them. */
const INJECTED = /^(tauri::)?(State|AppHandle|Window|WebviewWindow|Webview|ipc::Request)\b/;

export function rustCommands(files: SourceFile[]): Command[] {
  const out: Command[] = [];
  for (const { source } of files) {
    const text = stripRust(source);
    for (const m of text.matchAll(/#\[tauri::command[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*pub (?:async )?fn (\w+)(?:<[^>]*>)?\(/g)) {
      const args = new Map<string, boolean>();
      for (const param of splitList(bracketed(text, m.index + m[0].length - 1))) {
        const [, name, type] = /^(?:mut )?(\w+)\s*:\s*([\s\S]+)$/.exec(param) ?? [];
        if (name && !INJECTED.test(type)) args.set(camel(name), type.startsWith("Option<"));
      }
      out.push({ name: m[1], args });
    }
  }
  return out;
}

/** Names listed in `generate_handler![…]`. */
export function registeredCommands(libRs: string): string[] {
  const text = stripRust(libRs);
  const at = text.indexOf("generate_handler![");
  return splitList(bracketed(text, at + "generate_handler!".length)).map((p) => p.split("::").pop() as string);
}

/** Every `invoke("name", { … })`. `args` is null when they aren't an object literal. */
export function invokeCalls(files: SourceFile[]): { file: string; name: string; args: string[] | null }[] {
  const out: { file: string; name: string; args: string[] | null }[] = [];
  for (const { file, source } of files) {
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "invoke") {
        const [name, args] = node.arguments;
        const literal = args === undefined || ts.isObjectLiteralExpression(args);
        const names = args && ts.isObjectLiteralExpression(args) ? args.properties.map((p) => p.name?.getText(sf) ?? "…") : [];
        out.push({ file, name: name && ts.isStringLiteral(name) ? name.text : "?", args: literal ? names : null });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

/** Structs with `derive(Serialize)` or `derive(Deserialize)` and named fields; `serde(flatten)` is followed. */
export function rustShapes(files: SourceFile[]): Shape[] {
  const own = new Map<string, { flattened: string[]; fields: Map<string, boolean> }>();
  for (const { source } of files) {
    const text = stripRust(source);
    for (const m of text.matchAll(/((?:#\[[^\]]*\]\s*)+)pub struct (\w+)\s*\{/g)) {
      const [head, attrs, name] = m;
      if (!/derive\([^)]*\b(Serialize|Deserialize)\b/.test(attrs)) continue;
      const rename = /rename_all = "(\w+)"/.exec(attrs)?.[1];
      const shape = { flattened: [] as string[], fields: new Map<string, boolean>() };
      for (const field of splitList(bracketed(text, m.index + head.length - 1))) {
        const [, fieldAttrs, id, type] = /^((?:#\[[^\]]*\]\s*)*)(?:pub(?:\([^)]*\))? )?(?:r#)?(\w+)\s*:\s*([\s\S]+)$/.exec(field) ?? [];
        if (!id || /serde\([^)]*\b(skip|skip_serializing)\b(?!_)/.test(fieldAttrs)) continue;
        if (/serde\([^)]*\bflatten\b/.test(fieldAttrs)) {
          shape.flattened.push(type.split("::").pop() as string);
          continue;
        }
        const wire = /rename = "([^"]+)"/.exec(fieldAttrs)?.[1] ?? (rename === "camelCase" ? camel(id) : id);
        shape.fields.set(wire, type.startsWith("Option<"));
      }
      own.set(name, shape);
    }
  }
  return inherit(own, (s) => s.flattened);
}

/** Add the fields of the shapes each one builds on. */
function inherit<S extends { fields: Map<string, boolean> }>(own: Map<string, S>, parents: (shape: S) => string[]): Shape[] {
  const all = (name: string): [string, boolean][] => {
    const shape = own.get(name);
    return shape ? [...parents(shape).flatMap(all), ...shape.fields] : [];
  };
  return [...own.keys()].map((name) => ({ name, fields: new Map(all(name)) }));
}

/** Exported interfaces, with inherited fields when the parent is in `files` too. */
export function tsShapes(files: SourceFile[]): Shape[] {
  const own = new Map<string, { parents: string[]; fields: Map<string, boolean> }>();
  for (const { file, source } of files) {
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    for (const node of sf.statements) {
      if (!ts.isInterfaceDeclaration(node)) continue;
      const fields = new Map<string, boolean>();
      for (const member of node.members) {
        if (!ts.isPropertySignature(member)) continue;
        const nullable = !!member.questionToken || (member.type ? /\bnull\b|^unknown$/.test(member.type.getText(sf)) : true);
        fields.set(member.name.getText(sf).replace(/^["']|["']$/g, ""), nullable);
      }
      const parents = (node.heritageClauses ?? []).flatMap((h) => h.types.map((t) => t.expression.getText(sf)));
      own.set(node.name.text, { parents, fields });
    }
  }
  return inherit(own, (s) => s.parents);
}
