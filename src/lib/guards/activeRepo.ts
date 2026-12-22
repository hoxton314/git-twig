/**
 * Static check behind the "explicit repository" rule (AGENTS.md): an action
 * works on the repository it was started for, never on "whatever tab is
 * active by now". Used by `activeRepo.test.ts`, which fails CI on new breaks.
 *
 * Findings:
 *  - `after-await`: the active path (or a value derived from it, such as
 *    `const repoPath = $derived($activeRepoPath)`) is read after an `await` in
 *    the same function. The user may have switched tabs meanwhile. Comparing
 *    it (`$activeRepoPath === path`) is fine: that is how a stale result is
 *    recognised.
 *  - `state-after-await`: the same for stores describing the active
 *    repository (`$operationState`, `$branches`, …): after an `await` they may
 *    already describe another one. Read the state for `path` instead, or copy
 *    it before the `await`.
 *  - `fallback`: `path ?? get(activeRepoPath)` or a parameter defaulting to
 *    the active repository. It turns a forgotten argument into a wrong-repo
 *    bug instead of a type error.
 *  - `import`: a module outside `ACTIVE_REPO_MODULES` uses `activeRepoPath`.
 *
 * `// active-repo-ok: <why>` on the line above accepts a read, for code that
 * has just checked that the tab is still the same.
 */
import ts from "typescript";

export interface ActiveRepoFinding {
  kind: "after-await" | "state-after-await" | "fallback" | "import";
  line: number;
  text: string;
}

/**
 * Modules in `src/lib` that may know the active repository: stores holding
 * the visible repo's state and code that switches tabs. Everything else takes
 * a `path`.
 */
export const ACTIVE_REPO_MODULES = new Set([
  "lib/stores/repos.ts",
  "lib/stores/graph.ts",
  "lib/stores/graphSearch.ts",
  "lib/stores/lfs.ts",
  "lib/stores/operation.ts",
  "lib/stores/remotes.ts",
  "lib/stores/repotools.ts",
  "lib/stores/tags.ts",
  "lib/stores/commitUi.ts",
  "lib/stores/fileviews.ts",
  "lib/stores/settings.ts",
  "lib/stores/autofetch.ts",
  "lib/groupActions.ts",
  "lib/paletteProviders.ts",
]);

const LIVE_STORES = ["activeRepoPath", "activeRepo"];

/** Stores whose value belongs to the active repository. */
const STATE_STORES = [
  "bisectState",
  "branches",
  "commitGraph",
  "lfsStatus",
  "operationState",
  "remotes",
  "stashEntries",
  "submodules",
  "tags",
  "workingStatus",
  "worktrees",
];

/** The `<script>` blocks of a component, with everything else blanked out. */
function scriptOf(source: string): string {
  let out = "";
  let last = 0;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  for (const m of source.matchAll(/(<script[^>]*>)([\s\S]*?)<\/script>/g)) {
    const start = m.index! + m[1].length;
    out += blank(source.slice(last, start)) + m[2];
    last = start + m[2].length;
  }
  return out + blank(source.slice(last));
}

type Fn = ts.FunctionLikeDeclaration;

function isFn(n: ts.Node): n is Fn {
  return (
    ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)
  );
}

const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

function isGet(n: ts.Node, stores: string[]): boolean {
  return (
    ts.isCallExpression(n) &&
    ts.isIdentifier(n.expression) &&
    n.expression.text === "get" &&
    n.arguments.length === 1 &&
    ts.isIdentifier(n.arguments[0]) &&
    stores.includes(n.arguments[0].text)
  );
}

/** `$name` or `get(name)` for one of `stores`. */
function isRead(n: ts.Node, stores: string[]): boolean {
  if (ts.isIdentifier(n) && n.text.startsWith("$") && stores.includes(n.text.slice(1))) return true;
  return isGet(n, stores);
}

const isDirectRead = (n: ts.Node) => isRead(n, LIVE_STORES);

function contains(n: ts.Node, test: (n: ts.Node) => boolean): boolean {
  return test(n) || !!ts.forEachChild(n, (c) => contains(c, test) || undefined);
}

/** `name` in `obj.name`, `{ name: … }`, a declaration… is not a read. */
function isNameOnly(n: ts.Identifier): boolean {
  const p = n.parent;
  return (
    (ts.isPropertyAccessExpression(p) && p.name === n) ||
    (ts.isPropertyAssignment(p) && p.name === n) ||
    (ts.isVariableDeclaration(p) && p.name === n) ||
    (ts.isParameter(p) && p.name === n) ||
    (ts.isBindingElement(p) && (p.name === n || p.propertyName === n)) ||
    ts.isTypeNode(p) ||
    ts.isPropertySignature(p)
  );
}

function functionsAround(n: ts.Node): Fn[] {
  const out: Fn[] = [];
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) if (isFn(p)) out.push(p);
  return out;
}

/** Whether `name` is redeclared (as a parameter or local) in `fn`. */
function shadows(fn: Fn, name: string): boolean {
  return contains(fn, (n) => {
    if (!((ts.isParameter(n) || ts.isVariableDeclaration(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name)))
      return false;
    if (n.name.text !== name) return false;
    return functionsAround(n)[0] === fn;
  });
}

/** End position of the first `await` that belongs to `fn` itself. */
function firstAwaitEnd(fn: Fn): number | null {
  let end: number | null = null;
  const walk = (n: ts.Node) => {
    if (n !== fn && isFn(n)) return;
    if (ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier)) {
      const e = ts.isAwaitExpression(n) ? n.getEnd() : n.expression.getEnd();
      if (end === null || e < end) end = e;
    }
    ts.forEachChild(n, walk);
  };
  if (fn.body) walk(fn.body);
  return end;
}

/** Whether `n` runs after an `await` of one of the functions around it. */
function afterAwait(n: ts.Node, fns: Fn[]): boolean {
  return fns.some((f) => {
    const end = firstAwaitEnd(f);
    return end !== null && n.getStart() >= end;
  });
}

function isAssignmentTarget(n: ts.Node): boolean {
  const p = n.parent;
  return ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken;
}

function isCompared(n: ts.Node): boolean {
  let c = n;
  while (ts.isParenthesizedExpression(c.parent) || ts.isNonNullExpression(c.parent)) c = c.parent;
  return ts.isBinaryExpression(c.parent) && COMPARISONS.has(c.parent.operatorToken.kind);
}

/** Check one file. `file` is relative to `src/`, with forward slashes. */
export function checkActiveRepoUse(file: string, source: string): ActiveRepoFinding[] {
  const code = file.endsWith(".svelte") ? scriptOf(source) : source;
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const lines = code.split("\n");
  const found: ActiveRepoFinding[] = [];
  const report = (kind: ActiveRepoFinding["kind"], n: ts.Node) => {
    const line = sf.getLineAndCharacterOfPosition(n.getStart()).line;
    if (/\/\/ active-repo-ok: \S/.test(lines[line - 1] ?? "")) return;
    found.push({ kind, line: line + 1, text: lines[line].trim() });
  };

  // Component state that follows the active repository.
  const live = new Set<string>();
  const collect = (n: ts.Node) => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      ts.isCallExpression(n.initializer) &&
      /^\$derived(\.by)?$/.test(n.initializer.expression.getText()) &&
      n.initializer.arguments.some((a) => isDirectRead(a) || (ts.isBinaryExpression(a) && contains(a, isDirectRead) && !isCompared(a.left) && a.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken))
    ) {
      live.add(n.name.text);
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);

  const inLib = file.startsWith("lib/");
  const visit = (n: ts.Node) => {
    if (inLib && !ACTIVE_REPO_MODULES.has(file) && ts.isImportSpecifier(n) && LIVE_STORES.includes((n.propertyName ?? n.name).text)) {
      report("import", n);
    }
    if (
      ts.isBinaryExpression(n) &&
      (n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || n.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
      isDirectRead(n.right)
    ) {
      report("fallback", n);
    }
    if (ts.isParameter(n) && n.initializer && contains(n.initializer, isDirectRead)) report("fallback", n);

    // The modules owning these stores check for a tab switch themselves.
    if (!ACTIVE_REPO_MODULES.has(file) && isRead(n, STATE_STORES) && !isCompared(n) && !isAssignmentTarget(n) && afterAwait(n, functionsAround(n))) {
      report("state-after-await", n);
    }

    const derivedRead = ts.isIdentifier(n) && live.has(n.text) && !isNameOnly(n);
    if ((isDirectRead(n) || derivedRead) && !isCompared(n) && !isAssignmentTarget(n)) {
      const fns = functionsAround(n);
      const scope = derivedRead ? fns.findIndex((f) => shadows(f, (n as ts.Identifier).text)) : -1;
      const reachable = derivedRead && scope !== -1 ? [] : fns;
      if (afterAwait(n, reachable)) report("after-await", n);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}
