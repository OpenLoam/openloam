/**
 * Undo/redo history as pure functions (React hook: `useUndoHistory`). The state is an immutable
 * snapshot. Consecutive edits with the same `key` (typing in one field) become one step.
 */
export const HISTORY_LIMIT = 100;
/** A longer pause than this between two edits starts a new step. */
export const GROUP_PAUSE_MS = 1000;
/** Typing without a pause is split into steps of at most this length. */
export const GROUP_MAX_MS = 10_000;

export type History<T> = {
  past: T[];
  present: T;
  future: T[];
  /** The step that the next edit may be added to. */
  group: { key: string; startedAt: number; at: number } | null;
};

export const createHistory = <T>(present: T): History<T> => ({ past: [], present, future: [], group: null });

/** Same JSON content, regardless of key order; `undefined` counts as missing. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== (b as unknown[]).length) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameJson(x[k], y[k]));
}

/**
 * A new state. An edit that changes nothing is ignored, so it neither makes a step nor clears redo.
 * `key`: what is being typed in, or null for an edit that is always a step of its own.
 */
export function pushState<T>(h: History<T>, next: T, key: string | null, at: number): History<T> {
  if (sameJson(next, h.present)) return h;
  const g = h.group;
  if (key !== null && g?.key === key && at - g.at <= GROUP_PAUSE_MS && at - g.startedAt <= GROUP_MAX_MS) {
    const before = h.past[h.past.length - 1];
    // Typed and removed again: no step that does nothing is left behind.
    if (h.past.length && sameJson(before, next)) return { past: h.past.slice(0, -1), present: before, future: [], group: null };
    return { ...h, present: next, future: [], group: { ...g, at } };
  }
  return {
    past: [...h.past, h.present].slice(-HISTORY_LIMIT),
    present: next,
    future: [],
    group: key === null ? null : { key, startedAt: at, at },
  };
}

export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], group: null };
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), group: null };
}

/** The next edit becomes a step of its own, so that the present state can be reached with undo. */
export const endGroup = <T>(h: History<T>): History<T> => (h.group ? { ...h, group: null } : h);

/** Swaps one state (by identity) for another wherever it is now, without adding a step. */
export function replaceState<T>(h: History<T>, from: T, to: T): History<T> {
  const swap = (s: T) => (s === from ? to : s);
  return { past: h.past.map(swap), present: swap(h.present), future: h.future.map(swap), group: h.group };
}
