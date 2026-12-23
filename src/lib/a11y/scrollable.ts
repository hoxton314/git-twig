/**
 * Action for content that scrolls sideways and has nothing in it to focus
 * (a read-only diff): while it doesn't fit, it is a Tab stop, so the arrow
 * keys can scroll it. WebKit, unlike Chromium, doesn't do that by itself.
 */
export function scrollable(node: HTMLElement, options: { label: string; disabled?: boolean }) {
  let opts = options;

  function update() {
    if (!opts.disabled && node.scrollWidth > node.clientWidth + 1) {
      node.tabIndex = 0;
      node.setAttribute("role", "group");
      node.setAttribute("aria-label", opts.label);
    } else if (node.hasAttribute("tabindex")) {
      for (const name of ["tabindex", "role", "aria-label"]) node.removeAttribute(name);
    }
  }

  const observer = new ResizeObserver(update);
  observer.observe(node);
  for (const child of node.children) observer.observe(child);

  return {
    update(next: { label: string; disabled?: boolean }) {
      opts = next;
      update();
    },
    destroy() {
      observer.disconnect();
    },
  };
}
