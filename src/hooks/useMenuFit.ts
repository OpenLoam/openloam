import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** full = normal spacing, tight = smaller spacing, compact = the menu button. */
export type MenuFit = 'full' | 'tight' | 'compact';
const STEPS: readonly MenuFit[] = ['full', 'tight', 'compact'];
const COMPACT = STEPS.length - 1;
/** Phones and small tablets always get the menu button (same limit as Tailwind's `md`). */
const MIN_WIDTH = 768;

/**
 * The elements in the row whose width follows their own content. A child that grows to fill the row
 * (logo in the centre) follows the window instead, so its children are used.
 */
function contentParts(row: HTMLElement): Element[] {
  return Array.from(row.children).flatMap((child) =>
    parseFloat(getComputedStyle(child).flexGrow) > 0 ? Array.from(child.children) : [child]);
}

/**
 * Chooses how the header row is shown from what actually fits. The width depends on the site's own menu,
 * logo, font and language, so a fixed breakpoint cannot know it.
 *
 * `contentKey` describes the row's content: when it changes the row is measured from the start again.
 * So it is when the logo or the font arrives, so the order they come in does not decide the result:
 * it is always the same as in a header that is mounted with everything in place.
 */
export function useMenuFit(contentKey: string) {
  const rowRef = useRef<HTMLDivElement>(null);
  /** The width each step needed the last time it did not fit. */
  const needed = useRef<number[]>([]);
  /** How wide the content was the first time it was measured at a step. */
  const seen = useRef<Partial<Record<number, string>>>({});
  /** Widths that have already led to a new start. Content that keeps changing back and forth must not do so for ever. */
  const handled = useRef(new Set<string>());
  const [step, setStep] = useState(() => (window.innerWidth < MIN_WIDTH ? COMPACT : 0));

  const restart = useCallback(() => {
    needed.current = [];
    seen.current = {};
    setStep(window.innerWidth < MIN_WIDTH ? COMPACT : 0);
  }, []);

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    if (window.innerWidth < MIN_WIDTH) { setStep(COMPACT); return; }
    // The same step with another width: something has loaded, and the widths in `needed` are from before it.
    const widths = contentParts(row).map((el) => Math.round(el.getBoundingClientRect().width)).join(' ');
    const change = `${step}: ${widths}`;
    if (step > 0 && seen.current[step] !== undefined && seen.current[step] !== widths && !handled.current.has(change)) {
      handled.current.add(change);
      restart();
      return;
    }
    seen.current[step] = widths;
    if (step < COMPACT && row.scrollWidth > row.clientWidth + 1) {
      needed.current[step] = row.scrollWidth;
      setStep(step + 1);
    } else if (step > 0 && row.clientWidth >= (needed.current[step - 1] ?? 0)) {
      setStep(step - 1);
    }
  }, [step, restart]);

  // Declared before the measuring effect: new content starts over from the roomiest step.
  useLayoutEffect(() => {
    handled.current.clear();
    restart();
  }, [restart, contentKey]);

  // The fallback font can be wider than the site's own. With the menu button showing, nothing in the row
  // changes size when the font arrives, so the widths measured before it are thrown away here.
  // A layout effect, so that a font cannot arrive between the first measurement and the listener.
  useLayoutEffect(() => {
    const fonts = document.fonts;
    fonts?.addEventListener?.('loadingdone', restart);
    return () => fonts?.removeEventListener?.('loadingdone', restart);
  }, [restart]);

  // Before paint, so the row is never seen overflowing.
  useLayoutEffect(measure, [measure, contentKey]);

  // The window, but also the logo: it loads later and changes the width.
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    for (const child of Array.from(row.children)) observer.observe(child);
    for (const part of contentParts(row)) observer.observe(part);
    return () => observer.disconnect();
  }, [measure, contentKey]);

  return { rowRef, fit: STEPS[step] };
}
