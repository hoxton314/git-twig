import { focusables } from "./focus";
import { movedIndex, treeMove, type Orientation } from "./keys";

export interface RovingOptions {
  /** CSS selector of the rows/items. */
  items: string;
  orientation?: Orientation;
  /** Selector of the item Tab lands on first (the selected one), if any. */
  current?: string;
  /** Trees: open or close a row (Right / Left on a row with aria-expanded). */
  onexpand?: (item: HTMLElement, expand: boolean) => void;
}

const CONTROLS = "button, a[href], input, select, textarea";

/**
 * Roving focus for lists, trees, tab strips and toolbars: the whole widget is
 * one Tab stop, arrow keys (Home, End; Left/Right in trees) move between its
 * items. Buttons inside a row can be reached with Tab from that row only, so
 * a list of 200 files isn't 400 stops.
 *
 * The action owns `tabindex` of the items and of the controls in them: in the
 * markup it is at most a constant `tabindex="-1"`, never a dynamic one. It follows rows that appear or disappear, and when
 * the focused row is removed (a file was staged) its neighbour takes over
 * instead of the focus falling back to the page.
 */
export function roving(node: HTMLElement, options: RovingOptions) {
  let opts = options;
  let active: HTMLElement | null = null;
  let activeIndex = 0;
  /** The focus is in this widget (kept while its row is being removed). */
  let focused = false;
  let scheduled = false;
  const parent = node.parentElement;

  const list = () =>
    Array.from(node.querySelectorAll<HTMLElement>(opts.items)).filter((el) => el.offsetParent !== null);

  function setTabIndex(el: HTMLElement, value: 0 | -1) {
    if (el.getAttribute("tabindex") !== String(value)) el.setAttribute("tabindex", String(value));
  }

  /** The last row is gone: stay nearby (the section's own controls). */
  function leave() {
    if (focused && document.activeElement === document.body && parent?.isConnected) focusables(parent)[0]?.focus();
  }

  function sync() {
    scheduled = false;
    if (!node.isConnected) return;
    const items = list();
    const lostRow = active !== null && !items.includes(active);
    if (!active || lostRow || !focused) {
      const preferred = !focused && opts.current ? items.find((el) => el.matches(opts.current!)) : undefined;
      const kept = active && !lostRow ? active : items[Math.min(activeIndex, items.length - 1)];
      active = preferred ?? kept ?? null;
    }
    activeIndex = active ? items.indexOf(active) : activeIndex;
    for (const item of node.querySelectorAll<HTMLElement>(opts.items)) {
      setTabIndex(item, item === active ? 0 : -1);
      for (const control of item.querySelectorAll<HTMLElement>(CONTROLS)) {
        // Nested items (a branch inside a folder row) have their own turn.
        if (control.closest(opts.items) !== item || control.hasAttribute("data-mouse-only")) continue;
        setTabIndex(control, item === active ? 0 : -1);
      }
    }
    if (lostRow && focused && document.activeElement === document.body) {
      if (active) active.focus();
      else leave();
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(sync);
  }

  function onFocusIn(e: FocusEvent) {
    focused = true;
    const item = (e.target as HTMLElement).closest<HTMLElement>(opts.items);
    if (item && node.contains(item) && item !== active) {
      active = item;
      schedule();
    }
  }

  function onFocusOut(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (to && node.contains(to)) return;
    // Removing the focused row also ends up here, with nothing focused next:
    // keep `focused` until the row list has been updated.
    if (to) focused = false;
    else setTimeout(() => (focused = node.contains(document.activeElement)), 0);
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    const item = target.closest<HTMLElement>(opts.items);
    if (!item || !node.contains(item)) return;
    const items = list();
    const index = items.indexOf(item);
    let next = movedIndex(e.key, index, items.length, opts.orientation ?? "vertical");
    if (next === null && opts.onexpand) {
      const move = treeMove(
        e.key,
        index,
        items.map((el) => {
          const expanded = el.getAttribute("aria-expanded");
          return { level: Number(el.getAttribute("aria-level") ?? 1), expanded: expanded === null ? undefined : expanded === "true" };
        }),
      );
      if (!move) return;
      if (move.kind !== "focus") {
        e.preventDefault();
        opts.onexpand(item, move.kind === "expand");
        return;
      }
      next = move.index;
    }
    if (next === null) return;
    e.preventDefault();
    // Before focusing: a row with tabindex -1 can be focused by script too.
    active = items[next];
    activeIndex = next;
    schedule();
    items[next].focus();
  }

  node.addEventListener("focusin", onFocusIn);
  node.addEventListener("focusout", onFocusOut);
  node.addEventListener("keydown", onKeydown);
  const observer = new MutationObserver(schedule);
  observer.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "aria-selected", "aria-current", "aria-checked", "disabled"] });
  sync();

  return {
    update(next: RovingOptions) {
      opts = next;
      schedule();
    },
    destroy() {
      observer.disconnect();
      node.removeEventListener("focusin", onFocusIn);
      node.removeEventListener("focusout", onFocusOut);
      node.removeEventListener("keydown", onKeydown);
      if (focused) queueMicrotask(leave);
    },
  };
}
