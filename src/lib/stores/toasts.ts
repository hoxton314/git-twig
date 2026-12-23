import { writable } from "svelte/store";

export type ToastKind = "info" | "success" | "error" | "warning";

export interface Toast {
  id: number;
  kind: ToastKind;
  title?: string;
  message: string;
  /** Optional inline action button, e.g. "Undo". */
  action?: { label: string; run: () => void | Promise<void> };
}

export interface ToastOptions {
  title?: string;
  /** Milliseconds before auto-dismiss; 0 keeps it until dismissed. */
  duration?: number;
  action?: Toast["action"];
}

export const toasts = writable<Toast[]>([]);

let nextId = 1;

/** Running auto-dismiss timers and their full length. */
const timers = new Map<number, { duration: number; handle?: ReturnType<typeof setTimeout> }>();
let held = false;

function start(id: number) {
  const timer = timers.get(id);
  if (timer && !held) timer.handle = setTimeout(() => dismissToast(id), timer.duration);
}

/** Stop the clocks while the pointer or the focus is on a notification… */
export function holdToasts() {
  held = true;
  for (const timer of timers.values()) clearTimeout(timer.handle);
}

/** …and start them again from the beginning once it left. */
export function releaseToasts() {
  if (!held) return;
  held = false;
  for (const id of timers.keys()) start(id);
}

/** Non-blocking notification. Errors and offers (an action button) stay longer by default. */
export function toast(kind: ToastKind, message: string, opts: ToastOptions = {}): number {
  const id = nextId++;
  toasts.update((list) => [...list, { id, kind, message, title: opts.title, action: opts.action }]);
  const duration = opts.duration ?? (kind === "error" || opts.action ? 8000 : 4000);
  if (duration > 0) {
    timers.set(id, { duration });
    start(id);
  }
  return id;
}

export function dismissToast(id: number) {
  clearTimeout(timers.get(id)?.handle);
  timers.delete(id);
  toasts.update((list) => list.filter((t) => t.id !== id));
}

/** Show an error toast for a failed operation (accepts thrown values). */
export function toastError(title: string, err: unknown) {
  return toast("error", err instanceof Error ? err.message : String(err), { title });
}
