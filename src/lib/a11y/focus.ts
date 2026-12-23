/** Focus helpers shared by dialogs, menus and the panels of the main window. */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function visible(el: HTMLElement): boolean {
  return el.offsetParent !== null || el === document.activeElement;
}

/** Elements inside `root` that Tab stops at, in order. */
export function focusables(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && visible(el));
}

/** Keep Tab inside `root` (call from a keydown handler). */
export function trapTab(e: KeyboardEvent, root: HTMLElement) {
  if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey) return;
  const items = focusables(root);
  if (items.length === 0) {
    e.preventDefault();
    root.focus();
    return;
  }
  const active = document.activeElement;
  const outside = !root.contains(active) || active === root;
  if (e.shiftKey && (outside || active === items[0])) {
    e.preventDefault();
    items[items.length - 1].focus();
  } else if (!e.shiftKey && (outside || active === items[items.length - 1])) {
    e.preventDefault();
    items[0].focus();
  }
}

/**
 * Action for menus and popovers without a backdrop of their own: Tab stays
 * inside, and closing returns the focus to where it was (unless the user has
 * already moved it elsewhere).
 */
export function containFocus(node: HTMLElement) {
  const previous = document.activeElement as HTMLElement | null;
  const onKeydown = (e: KeyboardEvent) => trapTab(e, node);
  node.addEventListener("keydown", onKeydown);
  return {
    destroy() {
      node.removeEventListener("keydown", onKeydown);
      const active = document.activeElement;
      const lost = !active || active === document.body || node.contains(active);
      if (lost && previous?.isConnected) previous.focus({ preventScroll: true });
    },
  };
}

/**
 * Open the context menu of the focused element the way a right click on it
 * would (Shift+F10). Returns false when nothing there has a menu.
 */
export function openMenuAtFocus(): boolean {
  const el = document.activeElement;
  if (!el || el === document.body) return false;
  const r = el.getBoundingClientRect();
  const event = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: r.left + Math.min(24, r.width / 2),
    clientY: r.bottom,
  });
  return !el.dispatchEvent(event);
}

/** `behavior` for scrollTo/scrollIntoView: no animation for people who turned it off. */
export function scrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

// ── Panels of the main window (F6 / Shift+F6) ─────────────────────────

const PANEL = "[data-panel]";
/** Where the focus last was in each panel, so coming back continues there. */
const lastFocus = new WeakMap<Element, HTMLElement>();

function panelTarget(panel: HTMLElement): HTMLElement | undefined {
  const last = lastFocus.get(panel);
  if (last?.isConnected && panel.contains(last) && last.tabIndex >= 0 && visible(last)) return last;
  // The part of the panel that matters most (its list), else its first control.
  const main = panel.querySelector<HTMLElement>("[data-panel-focus]");
  if (main) {
    const target = main.tabIndex >= 0 ? main : focusables(main)[0];
    if (target) return target;
  }
  return focusables(panel)[0];
}

/** Move the focus to the next (1) or previous (-1) panel that can take it. */
export function focusPanel(delta: 1 | -1) {
  const panels = Array.from(document.querySelectorAll<HTMLElement>(PANEL)).filter((p) => p.offsetParent !== null);
  if (panels.length === 0) return;
  const current = document.activeElement?.closest<HTMLElement>(PANEL);
  let i = current ? panels.indexOf(current) : delta > 0 ? -1 : 0;
  for (let step = 0; step < panels.length; step++) {
    i = (i + delta + panels.length) % panels.length;
    const target = panelTarget(panels[i]);
    if (target) {
      target.focus();
      return;
    }
  }
}

/** Remember the last focused element of every panel. Returns the clean-up. */
export function trackPanelFocus(): () => void {
  const onFocusIn = (e: FocusEvent) => {
    const el = e.target as HTMLElement;
    const panel = el.closest?.(PANEL);
    if (panel) lastFocus.set(panel, el);
  };
  document.addEventListener("focusin", onFocusIn);
  return () => document.removeEventListener("focusin", onFocusIn);
}
