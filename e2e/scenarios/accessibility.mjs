// Without a mouse: axe on the main screens in both themes, the focus is always
// visible, and the everyday work is done with the keyboard alone.
import { assert, assertEqual, scenario, sleep, until } from "../harness.mjs";

let repo;

/** Describe the focused element. */
const FOCUSED = `
  const e = document.activeElement;
  if (!e || e === document.body) return null;
  const probe = document.createElement("i");
  probe.style.color = "var(--ink-accent)";
  document.body.append(probe);
  const ink = getComputedStyle(probe).color;
  probe.remove();
  const cs = getComputedStyle(e);
  // Search fields show the focus on the box around them.
  let ring = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 1;
  for (let p = e, i = 0; !ring && p && i < 3; p = p.parentElement, i++) ring = getComputedStyle(p).borderTopColor === ink;
  // The switches in the settings: the real checkbox is hidden, its slider has the ring.
  const slider = e.nextElementSibling;
  if (!ring && slider?.classList.contains("toggle-slider")) ring = getComputedStyle(slider).outlineStyle !== "none";
  const seen = (window.__seen ??= new Set());
  const again = seen.has(e);
  seen.add(e);
  const r = e.getBoundingClientRect();
  return {
    again, ring,
    what: e.tagName.toLowerCase() + "." + (e.getAttribute("class") ?? "").replace(/ ?svelte-\\w+/g, "").trim() + " " +
      (e.getAttribute("aria-label") ?? e.textContent.trim().slice(0, 40)),
    inView: r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth,
  };`;

await scenario("Accessibility", {
  settings: { custom_themes: [{ id: "t1", name: "Mine", base: "dark", colors: { "--color-bg": "#101018" } }] },

  setup(world) {
    const bare = world.bare("origin.git");
    repo = world.repo("project");
    repo.commit("Initial commit", { "README.md": "# Project\n", "src/app.ts": "import a\n\n// a comment\nexport const n = 42;\n" });
    repo.git("tag", "v1.0.0");
    repo.git("checkout", "-q", "-b", "feature/login");
    repo.commit("Login form", { "src/login.ts": "export const login = () => true;\n" });
    repo.git("checkout", "-q", "main");
    repo.git("merge", "-q", "--no-ff", "feature/login", "-m", "Merge the login form");
    repo.git("remote", "add", "origin", bare);
    repo.git("push", "-q", "-u", "origin", "main");
    repo.write("README.md", "stashed\n");
    repo.git("stash", "push", "-q", "-m", "half done");
    repo.commit("Unpushed work", { "src/app.ts": "import a\nimport b\n\n// another comment\nexport const n = 43;\n" });
    repo.write("src/app.ts", "import a\nimport c\n\n// another comment\nexport const n = 44;\n");
    repo.write("notes.txt", "untracked\n");
    return [repo];
  },

  async test(app, step) {
    const focused = () => app.js("return document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent.trim() ?? '';");
    const focusIn = (css) => app.js("return !!document.activeElement?.closest(arguments[0]);", css);
    /** Press Tab until everything was focused once; returns the stops. */
    const walk = async () => {
      await app.js("window.__seen = new Set(); document.activeElement?.blur();");
      const stops = [];
      for (let i = 0; i < 150; i++) {
        await app.press("Tab");
        const f = await app.js(FOCUSED);
        if (f?.again) return stops;
        if (f) stops.push(f);
      }
      throw new Error(`Tab doesn't come back to the start: ${stops.length} stops`);
    };
    const checkStops = (stops, what) => {
      assertEqual(stops.filter((s) => !s.ring).map((s) => s.what), [], `${what}: focused, but not shown`);
      assertEqual(stops.filter((s) => !s.inView).map((s) => s.what), [], `${what}: focused outside the window`);
    };

    await step("the main window has no axe findings", async () => {
      await app.sees(".commit-row .summary", "Unpushed work");
      await app.accessible("main window");
      await app.click(".commit-row .summary", "Unpushed work");
      await app.sees(".diff-panel", "app.ts");
      await app.accessible("commit selected");
      await app.click(".file-item", "app.ts");
      await app.sees(".diff-panel", "Stage hunk");
      await app.js("const h = document.querySelector('.stash-section .section-header'); if (h.getAttribute('aria-expanded') !== 'true') h.click();");
      await app.sees(".stash-item", "half done");
      await app.accessible("changed file selected");
    });

    await step("Tab goes through the main window in a few steps, always visibly", async () => {
      const stops = await walk();
      checkStops(stops, "main window");
      assert(stops.length > 30, `only ${stops.length} stops`);
      // Lists are one stop each, however long they are.
      assert(stops.length < 90, `${stops.length} stops: a list isn't a single Tab stop any more`);
    });

    await step("F6 moves between the panels", async () => {
      await app.js("document.activeElement?.blur();");
      const panels = [];
      for (let i = 0; i < 6; i++) {
        await app.press("F6");
        panels.push(await app.js("return document.activeElement.closest('[data-panel]')?.getAttribute('aria-label') ?? document.activeElement.closest('[data-panel]')?.tagName ?? '-';"));
      }
      assert(new Set(panels).size >= 5, `panels: ${JSON.stringify(panels)}`);
      const last = panels.at(-1);
      await app.press("F6", "Shift+F6");
      assertEqual(await app.js("const p = document.activeElement.closest('[data-panel]'); return p.getAttribute('aria-label') ?? p.tagName;"), last, "panel after going back");
    });

    await step("a file is staged and committed from the keyboard", async () => {
      await app.js("document.querySelector('.file-item').focus();");
      for (let i = 0; i < 5 && !(await focused()).includes("notes.txt"); i++) await app.press("Down");
      for (let i = 0; i < 5 && !(await focused()).includes("notes.txt"); i++) await app.press("Up");
      assert((await focused()).includes("notes.txt"), `focused: ${await focused()}`);
      for (let i = 0; i < 4 && (await focused()) !== "Stage file"; i++) await app.press("Tab");
      await app.press("Enter");
      await until(() => repo.status().includes("A  notes.txt"), "notes.txt to be staged");
      await app.js("document.querySelector('textarea[aria-label=\"Commit message\"]').focus();");
      await app.press(..."Notes", "Ctrl+Enter");
      await until(() => repo.log()[0] === "Notes", "the commit");
      await app.sees(".commit-row .summary", "Notes");
    });

    await step("the commit list and its menu work with the keyboard", async () => {
      await app.js("document.querySelector('.commit-graph').focus();");
      const selected = () => app.js("return document.getElementById(document.querySelector('.commit-graph').getAttribute('aria-activedescendant'))?.textContent ?? '';");
      await app.press("Home", "Up");
      await until(async () => (await selected()).includes("Uncommitted changes"), async () => `the uncommitted changes (${await selected()})`);
      await app.press("Down", "Down");
      await until(async () => (await selected()).includes("Unpushed work"), async () => `the selection to move (${await selected()})`);
      await app.press("Shift+F10");
      await until(() => focusIn(".context-menu"), "the menu to take the focus");
      await app.accessible("commit menu");
      const first = await focused();
      await app.press("Down");
      assert((await focused()) !== first, "Down doesn't move in the menu");
      await app.press("Escape");
      await until(async () => !(await app.has(".context-menu")), "the menu to close");
      assert(await focusIn(".commit-graph"), `focus after the menu: ${await focused()}`);
    });

    await step("dialogs keep the focus inside and give it back", async () => {
      await app.js("document.querySelector('button[aria-label=\"Manage remotes\"]').focus();");
      await app.press("Enter");
      await app.s.waitFor('[aria-modal="true"]');
      await until(() => focusIn('[aria-modal="true"]'), "the dialog to take the focus");
      await app.accessible("remotes");
      for (let i = 0; i < 14; i++) {
        await app.press("Tab");
        assert(await focusIn('[aria-modal="true"]'), `Tab left the dialog after ${i + 1} steps`);
      }
      await app.press("Shift+Tab");
      assert(await focusIn('[aria-modal="true"]'), "Shift+Tab left the dialog");
      await app.press("Escape");
      await app.noDialog();
      assertEqual(await focused(), "Manage remotes", "focus after the dialog");
    });

    await step("the command palette has no axe findings", async () => {
      await app.press("Ctrl+k");
      await app.s.waitFor(".palette-input");
      await app.accessible("command palette");
      await app.press("Escape");
    });

    await step("panels are resized with the arrow keys", async () => {
      const width = () => app.js("return document.querySelector('.staging-panel').getBoundingClientRect().width;");
      const before = await width();
      await app.js("document.querySelector('[role=separator][aria-label=\"Width of the changes panel\"]').focus();");
      await app.press("Left", "Left");
      await until(async () => (await width()) > before + 15, async () => `the panel to grow from ${before} (${await width()})`);
      await app.press("Right", "Right");
      await until(async () => Math.abs((await width()) - before) < 2, "the panel to shrink back");
    });

    await step("the interface zooms to 200% with everything still on the screen", async () => {
      const inner = () => app.js("return innerWidth;");
      const full = await inner();
      await app.js("document.querySelector('.commit-graph').focus();");
      await app.press("Ctrl+=");
      await until(async () => (await inner()) < full * 0.95, "the zoom to apply");
      for (let i = 0; i < 6; i++) await app.press("Ctrl+=");
      await until(async () => Math.abs((await inner()) - full / 2) < 5, async () => `200% (${await inner()} of ${full})`);
      // The staging panel may scroll; nothing may be cut off sideways or be
      // out of reach.
      const lost = await app.js(`
        const inside = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1; };
        return ['.commit-btn', 'textarea[aria-label="Commit message"]', '.settings-btn', '.tab.active', '.commit-row .summary', '.branch-item', '.file-item']
          .filter((css) => { const e = document.querySelector(css); e?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return !e || !inside(e); });`);
      assertEqual(lost, [], "outside the window at 200%");
      const main = await app.js("return document.querySelector('.main-area').getBoundingClientRect().width;");
      assert(main >= 240, `the graph is ${main} px wide at 200%`);
      await app.js("document.querySelector('.staging-area .body').scrollTop = 0;");
      await app.accessible("main window at 200%");
      await app.press("Ctrl+0");
      await until(async () => (await inner()) === full, "the zoom to reset");
    });

    await step("every settings page has no axe findings and shows the focus", async () => {
      await app.press("Ctrl+,");
      await app.s.waitFor(".settings-screen .nav-item");
      const pages = await app.s.texts(".nav-item");
      assert(pages.length >= 8, `pages: ${JSON.stringify(pages)}`);
      for (const page of pages) {
        await app.click(".nav-item", page);
        await sleep(300);
        await app.accessible(`settings: ${page}`);
      }
      await app.click(".nav-item", "Appearance");
      await app.s.waitFor("#zoom-select");
      checkStops(await walk(), "appearance settings");
    });

    await step("the home screen has no axe findings", async () => {
      await app.press("Ctrl+h");
      await app.s.waitFor(".home-btn.active");
      await sleep(300);
      await app.accessible("home");
      checkStops(await walk(), "home");
    });
  },
});
