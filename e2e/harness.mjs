// Shared setup of the end-to-end tests: an isolated environment, the app under
// tauri-driver, and helpers that act like a user. Each scenario file calls
// `scenario()` once and runs as its own process (see run.mjs).
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Session } from "./webdriver.mjs";

const root = resolve(import.meta.dirname, "..");
const app = process.env.TWIG_E2E_APP ?? join(root, "src-tauri/target/debug/twig");
const driverBin = process.env.TAURI_DRIVER ?? "tauri-driver";
const port = Number(process.env.TWIG_E2E_PORT ?? 4444);
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/** Keys for `app.press()` (WebDriver code points). */
export const KEYS = {
  Tab: "\uE004",
  Enter: "\uE007",
  Shift: "\uE008",
  Ctrl: "\uE009",
  Escape: "\uE00C",
  End: "\uE010",
  Home: "\uE011",
  Left: "\uE012",
  Up: "\uE013",
  Right: "\uE014",
  Down: "\uE015",
  F6: "\uE036",
  F10: "\uE03A",
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function assert(cond, message) {
  if (!cond) throw new Error(message);
}

export function assertEqual(actual, expected, what) {
  if (isDeepStrictEqual(actual, expected)) return;
  throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** Poll until `cond` returns something truthy, and return it. */
export async function until(cond, what, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await cond();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${typeof what === "function" ? await what() : what}`);
}

/** A throwaway repository on disk. */
export class Repo {
  constructor(path, env) {
    this.path = path;
    this.env = env;
  }

  /** Run git here; throws on failure. Reads never take `index.lock` from the app. */
  git(...args) {
    return execFileSync("git", ["--no-optional-locks", ...args], {
      cwd: this.path,
      env: this.env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  /** Like `git`, for commands expected to fail (a conflicting merge). */
  tryGit(...args) {
    try {
      return this.git(...args);
    } catch {
      return null;
    }
  }

  write(file, text, opts) {
    const path = join(this.path, file);
    mkdirSync(resolve(path, ".."), { recursive: true });
    writeFileSync(path, text, opts);
  }

  commit(message, files = {}) {
    for (const [file, text] of Object.entries(files)) this.write(file, text);
    this.git("add", "-A");
    this.git("commit", "-q", "--allow-empty", "-m", message);
    return this.git("rev-parse", "HEAD").trim();
  }

  hook(name, script) {
    this.write(join(".git", "hooks", name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  }

  log(...args) {
    return this.git("log", "--format=%s", ...args).trim().split("\n").filter(Boolean);
  }

  status() {
    return this.git("status", "--porcelain").replace(/\n$/, "").split("\n").filter(Boolean);
  }
}

/** The running app: a WebDriver session plus user-level actions. */
export class App {
  constructor(session) {
    this.s = session;
  }

  js(script, ...args) {
    return this.s.execute(script, args.map((a) => (a?.el ? { [ELEMENT]: a.el } : a)));
  }

  /** Press a shortcut such as "Ctrl+Shift+L" in the focused element. */
  key(shortcut) {
    const parts = shortcut.split("+");
    const key = parts.pop();
    return this.js(
      `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', {
        key: arguments[0], ctrlKey: arguments[1], shiftKey: arguments[2], altKey: arguments[3], bubbles: true, cancelable: true }));`,
      key,
      parts.includes("Ctrl"),
      parts.includes("Shift"),
      parts.includes("Alt"),
    );
  }

  /**
   * Press real keys, one shortcut after another ("Tab", "Shift+F10"): unlike
   * `key()`, the browser moves the focus and activates buttons itself.
   */
  async press(...shortcuts) {
    const actions = [];
    for (const shortcut of shortcuts) {
      const keys = shortcut.split("+").map((k) => KEYS[k] ?? k);
      for (const value of keys) actions.push({ type: "keyDown", value });
      for (const value of keys.reverse()) actions.push({ type: "keyUp", value });
    }
    await this.s.cmd("POST", "/actions", { actions: [{ type: "key", id: "keyboard", actions }] });
  }

  /**
   * Fail when axe finds an accessibility problem in what is on the screen, or
   * unreadable colours in either built-in theme.
   */
  async accessible(what) {
    if (!(await this.js("return typeof window.axe === 'object';"))) await this.js(axeSource);
    const run = (theme, only) =>
      this.js(
        `const [theme, only] = arguments;
         const root = document.documentElement;
         const before = root.getAttribute("data-theme");
         root.setAttribute("data-theme", theme);
         // Colours half-way through a transition aren't the theme's.
         for (const animation of document.getAnimations()) {
           try { animation.finish(); } catch { /* endless: a spinner */ }
         }
         const options = {
           resultTypes: ["violations"],
           runOnly: only
             ? { type: "rule", values: only }
             : { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
           // Experimental, and wrong for rows which contain buttons with names of their own.
           rules: only ? {} : { "label-content-name-mismatch": { enabled: false } },
         };
         return window.axe.run(document, options).then((r) => {
           root.setAttribute("data-theme", before);
           return r.violations.flatMap((v) => v.nodes
             // The splitters between the panels belong to no landmark.
             .filter((n) => !(v.id === "region" && n.html.includes('role="separator"')))
             .map((n) => theme + ": " + v.id + " at " + n.target.join(" ") + ": " +
               [...n.any, ...n.all, ...n.none].map((c) => c.message).join("; ")));
         });`,
        theme,
        only ?? null,
      );
    const found = [...(await run("dark")), ...(await run("light", ["color-contrast"]))];
    if (found.length > 0) throw new Error(`${what}: ${found.length} accessibility problem(s)\n${found.slice(0, 20).join("\n")}`);
  }

  /** What happens when the user comes back from another program: Twig reloads. */
  refocus() {
    return this.js("return window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tauri://focus', payload: null });");
  }

  /** Run a command-palette action by its visible name. */
  async action(label) {
    await this.key("Ctrl+K");
    const [box] = await this.s.waitFor(".palette-input");
    await this.s.type(box, label);
    await until(async () => (await this.s.texts(".palette-item"))[0]?.includes(label), async () =>
      `palette entry "${label}" (${JSON.stringify(await this.s.texts(".palette-item"))})`,
    );
    await this.s.type(box, "\uE007");
    await until(async () => !(await this.has(".palette")), "the palette to close");
  }

  async has(css) {
    return (await this.js("return document.querySelectorAll(arguments[0]).length;", css)) > 0;
  }

  /** Click the first `css` element containing `text`. */
  async click(css, text = "") {
    const el = await this.s.findByText(css, text);
    try {
      await this.s.click(el);
    } catch (err) {
      // Toasts float over the bottom-right buttons; close them like a user would.
      if (!/click intercepted/.test(String(err)) || !(await this.has(".toast"))) throw err;
      await this.dismissToasts();
      await this.s.click(el);
    }
    return el;
  }

  async dismissToasts() {
    await this.js("document.querySelectorAll('.toast .close').forEach((b) => b.click());");
    await until(async () => !(await this.has(".toast")), "the toasts to close");
  }

  /** Right-click `css` containing `text`, then pick `item` from the menu. */
  async menu(css, text, item) {
    const el = await this.s.findByText(css, text);
    await this.js(
      `const r = arguments[0].getBoundingClientRect();
       arguments[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5 }));`,
      { el },
    );
    await this.click(".context-menu .item", item);
  }

  /** Replace the value of a bound input or textarea. */
  async fill(css, value) {
    const [el] = await this.s.waitFor(css);
    await this.js(
      "arguments[0].value = arguments[1]; arguments[0].dispatchEvent(new Event('input', { bubbles: true }));",
      { el },
      value,
    );
    return el;
  }

  /** Wait for `css` whose texts include `text` (or none do, with `gone`). */
  sees(css, text, { gone = false, timeout = 20_000 } = {}) {
    return until(
      async () => (await this.s.texts(css)).some((t) => t.includes(text)) !== gone,
      async () => `${css} ${gone ? "without" : "with"} "${text}" (${JSON.stringify(await this.s.texts(css)).slice(0, 400)})`,
      timeout,
    );
  }

  /** Switch to the tab named `name` and wait for its graph. */
  async tab(name) {
    await this.click(".tab .tab-name", name);
    await this.sees(".tab.active .tab-name", name);
  }

  noDialog() {
    return until(async () => !(await this.has('[aria-modal="true"]')), "the dialog to close", 60_000);
  }

  /** Wait for a toast with `text`, then dismiss every toast. */
  async toast(text) {
    await this.sees(".toast", text);
    await this.dismissToasts();
  }
}

/**
 * Run one scenario: `setup(world)` prepares repositories and returns the ones
 * to open as tabs, `test(app, step, world)` drives the app.
 */
export async function scenario(name, { settings = {}, setup, test }) {
  if (!existsSync(app)) {
    console.error(`App binary not found: ${app}\nBuild it with: npm run tauri build -- --debug --no-bundle`);
    process.exit(2);
  }

  // ── Isolated environment ──────────────────────────────────────────
  const tmp = mkdtempSync(join(tmpdir(), "twig-e2e-"));
  const dir = (...p) => join(tmp, ...p);
  mkdirSync(dir("run"), { recursive: true, mode: 0o700 });
  const appData = dir("data", "dev.twig.app");
  mkdirSync(appData, { recursive: true });
  writeFileSync(
    dir("gitconfig"),
    "[user]\n\tname = Twig E2E\n\temail = e2e@twig.invalid\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n[protocol \"file\"]\n\tallow = always\n",
  );
  const env = {
    ...process.env,
    XDG_DATA_HOME: dir("data"),
    XDG_CONFIG_HOME: dir("config"),
    XDG_CACHE_HOME: dir("cache"),
    GIT_CONFIG_GLOBAL: dir("gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    // Software rendering under Xvfb: otherwise screenshots can show a stale frame.
    WEBKIT_DISABLE_COMPOSITING_MODE: "1",
    WEBKIT_DISABLE_DMABUF_RENDERER: "1",
  };

  const world = {
    tmp,
    env,
    /** `git init` a new repository. */
    repo(repoName) {
      mkdirSync(dir(repoName));
      const r = new Repo(dir(repoName), env);
      r.git("init", "-q");
      return r;
    },
    /** A bare repository to push to and fetch from. */
    bare(repoName) {
      execFileSync("git", ["init", "-q", "--bare", dir(repoName)], { env });
      return dir(repoName);
    },
    clone(from, repoName) {
      execFileSync("git", ["clone", "-q", from, dir(repoName)], { env, stdio: "ignore" });
      return new Repo(dir(repoName), env);
    },
  };

  const listening = (p) => fetch(`http://127.0.0.1:${p}/status`).then(() => true, () => false);
  if (await listening(port)) {
    console.error(`Port ${port} is already in use; set TWIG_E2E_PORT to a free port.`);
    process.exit(2);
  }

  const open = await setup(world);
  // Open the repos through a saved session (no native file dialog needed).
  const paths = open.map((r) => r.path);
  writeFileSync(join(appData, "session.json"), JSON.stringify({ paths, active: paths[0] ?? null }));
  writeFileSync(
    join(appData, "settings.json"),
    JSON.stringify({
      check_updates_on_startup: false,
      auto_fetch_interval: 0,
      confirm_destructive_ops: false,
      default_repo_dir: tmp,
      ...(typeof settings === "function" ? settings(world) : settings),
    }),
  );

  // ── Driver ────────────────────────────────────────────────────────
  // A private D-Bus session: Twig's single-instance lock is a D-Bus name, so
  // on the shared session bus the test app would hand off to a real running
  // Twig (and focus it) instead of starting.
  const hasDbusRunSession = (() => {
    try {
      execFileSync("dbus-run-session", ["--version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();
  if (!hasDbusRunSession) console.warn("dbus-run-session not found; using the shared session bus");
  // With a private bus also use a private runtime dir: otherwise a keyring
  // daemon activated on that bus finds and uses the developer's real one.
  // (Without one, keep the real runtime dir: zbus may locate the shared bus there.)
  if (hasDbusRunSession) env.XDG_RUNTIME_DIR = dir("run");
  const driverArgs = [driverBin, "--port", String(port), "--native-port", String(port + 1000)];
  const [cmd, ...cmdArgs] = hasDbusRunSession ? ["dbus-run-session", "--", ...driverArgs] : driverArgs;
  // Own process group, so cleanup also reaches tauri-driver under dbus-run-session.
  const driver = spawn(cmd, cmdArgs, { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let output = "";
  for (const stream of [driver.stdout, driver.stderr]) stream.on("data", (d) => (output = (output + d).slice(-50_000)));
  /** The app's output without what a bare X server and D-Bus session say. */
  const appOutput = () =>
    output
      .split("\n")
      .filter((l) => l.trim() && !/xdg-desktop-portal|dbus-daemon|fusermount|fuse init|AT-SPI|atk-bridge|atspi|MESA-EGL/.test(l))
      .join("\n");
  let driverExit = null;
  driver.on("error", (err) => {
    console.error(`Could not start ${driverBin}: ${err.message}\nInstall it with: cargo install tauri-driver --locked`);
    process.exit(2);
  });
  driver.on("exit", (code, signal) => (driverExit = `tauri-driver exited (${signal ?? code})`));

  let ui;
  let failed = false;
  /** Errors the page logged or threw since the last check. */
  const pageErrors = () => ui.js("return (window.__e2eErrors ?? []).splice(0);");
  const step = async (what, fn) => {
    process.stdout.write(`  • ${what} … `);
    const start = Date.now();
    await fn();
    const errors = await pageErrors();
    if (errors.length > 0) throw new Error(`the page reported errors:\n${errors.join("\n")}`);
    console.log(`ok (${((Date.now() - start) / 1000).toFixed(1)}s)`);
  };

  console.log(name);
  try {
    for (let i = 0; !(await listening(port)); i++) {
      if (driverExit) throw new Error(`${driverExit} before accepting connections (is WebKitWebDriver installed?)`);
      if (i > 100) throw new Error("tauri-driver did not start within 10s");
      await sleep(100);
    }
    const session = await Session.create(`http://127.0.0.1:${port}`, { "tauri:options": { application: app } });
    ui = new App(session);
    await ui.js(`
      const errors = (window.__e2eErrors = []);
      const text = (v) => (v instanceof Error ? v.stack || String(v) : typeof v === "string" ? v : JSON.stringify(v));
      const log = console.error;
      console.error = (...args) => { errors.push("console.error: " + args.map(text).join(" ")); log(...args); };
      window.addEventListener("error", (e) => errors.push("error: " + (e.error ? text(e.error) : e.message)));
      window.addEventListener("unhandledrejection", (e) => errors.push("unhandled rejection: " + text(e.reason)));
    `);
    await test(ui, step, world);
  } catch (err) {
    failed = true;
    console.log("FAILED");
    console.error(err);
    const errors = await (ui ? pageErrors().catch(() => []) : []);
    if (errors.length > 0) console.error(`page errors:\n${errors.join("\n")}`);
    if (appOutput()) console.error(`app and driver output:\n${appOutput()}`);
    // Leave evidence for CI artifacts / local debugging.
    const out = process.env.TWIG_E2E_ARTIFACTS ?? join(tmp, "artifacts");
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    try {
      mkdirSync(out, { recursive: true });
      const png = await ui?.s.screenshot();
      if (png) writeFileSync(join(out, `${slug}.png`), Buffer.from(png, "base64"));
      const html = await ui?.js("return document.documentElement.outerHTML;");
      if (html) writeFileSync(join(out, `${slug}.html`), html);
      console.error(`artifacts written to ${out}`);
    } catch (e) {
      console.error("could not capture artifacts:", e.message);
    }
  } finally {
    await ui?.s.close().catch(() => {});
    try {
      process.kill(-driver.pid, "SIGTERM");
    } catch {
      driver.kill();
    }
    // Keep the temp dir only when it holds failure evidence.
    if (!failed) {
      // A document portal started on the private bus mounts a FUSE fs at
      // <runtime>/doc until the bus exits; retry, and never fail a passed run
      // over a leftover temp dir.
      try {
        rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch (err) {
        console.warn(`Could not remove ${tmp}: ${err.message}`);
      }
    }
  }
  process.exit(failed ? 1 : 0);
}
