<script lang="ts">
  import { resizedValue } from "../../lib/a11y/keys";

  interface Props {
    /** What it resizes ("Width of the branch list"). */
    label: string;
    /** Direction of the line itself: vertical sits between columns. */
    orientation: "vertical" | "horizontal";
    value: number;
    min: number;
    max: number;
    step: number;
    /** Arrow key that makes the panel larger. */
    grows: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
    /** Size as text for screen readers ("260 px", "45%"). */
    valuetext: string;
    dragging: boolean;
    onmousedown: (e: MouseEvent) => void;
    onchange: (value: number) => void;
  }

  let { label, orientation, value, min, max, step, grows, valuetext, dragging, onmousedown, onchange }: Props = $props();

  function onkeydown(e: KeyboardEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const next = resizedValue(e.key, value, grows, { min, max, step });
    if (next === null) return;
    e.preventDefault();
    onchange(next);
  }
</script>

<!-- A focusable separator is a widget (WAI-ARIA "window splitter"). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="handle {orientation}"
  class:active={dragging}
  role="separator"
  tabindex="0"
  aria-label={label}
  title={label}
  aria-orientation={orientation}
  aria-valuenow={Math.round(value)}
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuetext={valuetext}
  {onmousedown}
  {onkeydown}
></div>

<style>
  .handle {
    position: relative;
    z-index: 2;
    flex-shrink: 0;
    background: var(--color-border);
  }

  .vertical {
    width: 3px;
    cursor: col-resize;
  }

  .horizontal {
    height: 3px;
    cursor: row-resize;
  }

  /* The line stays thin; the area that catches the mouse is wider. */
  .handle::before {
    content: "";
    position: absolute;
  }

  .vertical::before {
    inset: 0 -3px;
  }

  .horizontal::before {
    inset: -3px 0;
  }

  .handle:hover,
  .handle.active,
  .handle:focus-visible {
    background: var(--ink-accent);
  }

  .handle:focus-visible {
    outline-offset: 0;
  }
</style>
