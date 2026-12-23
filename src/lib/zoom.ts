/** Zoom of the whole interface, in percent (setting `zoom_percent`). */

export const ZOOM_LEVELS = [80, 90, 100, 110, 125, 150, 175, 200] as const;

const MIN = ZOOM_LEVELS[0];
const MAX = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];

/** A usable zoom for any stored value (settings.json can be edited by hand). */
export function validZoom(percent: unknown): number {
  const n = Number(percent);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX, Math.max(MIN, Math.round(n))) : 100;
}

/** The next level up (1) or down (-1) from `percent`; stays at the ends. */
export function stepZoom(percent: number, dir: 1 | -1): number {
  const current = validZoom(percent);
  const next = dir > 0 ? ZOOM_LEVELS.find((z) => z > current) : ZOOM_LEVELS.findLast((z) => z < current);
  return next ?? current;
}
