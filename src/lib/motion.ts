import type { MotionLevel } from './designTokens';

/**
 * Motion on the public pages (theme → Motion). The levels themselves are CSS in `src/index.css`, under
 * `html[data-motion]`. This file only says when a section comes into view, with one shared observer.
 *
 * `data-reveal` on a section:
 * - `wait`: below the screen and not seen yet. The only state in which the CSS hides anything.
 * - `in`:   plays its entrance.
 * - `done`: finished, or was already on the screen when motion was turned on.
 * Nothing is hidden without this script, in print or with reduced motion: the CSS rules don't apply then.
 */
const CACHE_KEY = 'design_motion_cache';
/** Longer than the longest entrance, so that content replaced later does not play it again. */
const PLAYED_MS = 2500;
const MAX_STEP = 8;

/** The level from the last visit, so that the first hero can play before the theme has been fetched. */
export function cachedMotion(): MotionLevel | undefined {
  try {
    const v = localStorage.getItem(CACHE_KEY);
    return v === 'calm' || v === 'lively' ? v : undefined;
  } catch {
    return undefined;
  }
}

export function cacheMotion(level: MotionLevel | undefined) {
  try {
    if (level) localStorage.setItem(CACHE_KEY, level);
    else localStorage.removeItem(CACHE_KEY);
  } catch {
    /* private mode etc. */
  }
}

/** Outermost sections only: one inside another moves with it. Never the toasts' own section, a dialog or a
 *  list that is regrouped while it is used (`data-motion-still`). */
const isTarget = (el: Element) => !el.matches('[aria-live], [data-motion-still]') && !el.parentElement?.closest('section, [role="dialog"], [role="alertdialog"]');

/** Starts following the sections under `root`. Returns the cleanup, which leaves everything visible. */
export function observeSections(root: HTMLElement): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => {};
  const timers = new Set<number>();

  const reveal = (el: Element) => {
    io.unobserve(el);
    // Cards in the same row come one after another
    el.querySelectorAll<HTMLElement>('.card-shadow').forEach((card) => {
      const i = Array.prototype.indexOf.call(card.parentElement?.children ?? [], card) as number;
      card.style.setProperty('--motion-i', String(Math.min(Math.max(i, 0), MAX_STEP)));
    });
    el.setAttribute('data-reveal', 'in');
    const timer = window.setTimeout(() => { timers.delete(timer); el.setAttribute('data-reveal', 'done'); }, PLAYED_MS);
    timers.add(timer);
  };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) reveal(e.target);
  }, { rootMargin: '0px 0px -10% 0px' });

  const add = (el: Element, first: boolean) => {
    if (el.hasAttribute('data-reveal') || !isTarget(el)) return;
    if (el.getBoundingClientRect().top < window.innerHeight) {
      // Already visible when motion was turned on: hiding it now would be a flash
      if (first) el.setAttribute('data-reveal', 'done');
      else reveal(el);
      return;
    }
    el.setAttribute('data-reveal', 'wait');
    io.observe(el);
  };
  root.querySelectorAll('section').forEach((el) => add(el, true));

  const added = new MutationObserver((changes) => {
    for (const change of changes) for (const node of change.addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches('section')) add(node, false);
      node.querySelectorAll('section').forEach((el) => add(el, false));
    }
  });
  added.observe(root, { childList: true, subtree: true });

  // Focus can move to a section before it has been scrolled into view
  const onFocus = (e: FocusEvent) => {
    const el = (e.target as Element | null)?.closest?.('[data-reveal="wait"]');
    if (el) reveal(el);
  };
  root.addEventListener('focusin', onFocus);

  return () => {
    io.disconnect();
    added.disconnect();
    root.removeEventListener('focusin', onFocus);
    timers.forEach((id) => window.clearTimeout(id));
    root.querySelectorAll('[data-reveal]').forEach((el) => el.removeAttribute('data-reveal'));
  };
}
