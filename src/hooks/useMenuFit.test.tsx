import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useMenuFit, type MenuFit } from './useMenuFit';

/** What the row needs at each step, and the width it has. jsdom does no layout, so both are faked. */
let needs: Record<MenuFit, number>;
let width: number;
let resized: () => void = () => {};

function Row({ contentKey = 'a' }: { contentKey?: string }) {
  const { rowRef, fit } = useMenuFit(contentKey);
  return <div ref={rowRef} data-testid="row" data-fit={fit} />;
}
const fit = () => screen.getByTestId('row').dataset.fit;
const resize = (w: number) => act(() => { width = w; window.innerWidth = w; resized(); });

beforeEach(() => {
  needs = { full: 1100, tight: 1000, compact: 300 };
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { resized = cb; }
    observe() {} disconnect() {}
  });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return Math.max(width, needs[(this as HTMLElement).dataset.fit as MenuFit] ?? 0);
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); window.innerWidth = 1024; });

describe('useMenuFit', () => {
  it.each([[1200, 'full'], [1100, 'full'], [1050, 'tight'], [900, 'compact'], [500, 'compact']])('%i px gives %s', (w, expected) => {
    width = w; window.innerWidth = w;
    render(<Row />);
    expect(fit()).toBe(expected);
  });

  it('follows the window both ways', () => {
    width = 1200; window.innerWidth = 1200;
    render(<Row />);
    resize(1050); expect(fit()).toBe('tight');
    resize(900); expect(fit()).toBe('compact');
    resize(1050); expect(fit()).toBe('tight');
    resize(1200); expect(fit()).toBe('full');
  });

  it('measures again when the content changes', () => {
    width = 900; window.innerWidth = 900;
    const { rerender } = render(<Row />);
    expect(fit()).toBe('compact');
    needs = { full: 700, tight: 600, compact: 300 };
    rerender(<Row contentKey="b" />);
    expect(fit()).toBe('full');
  });

  it('measures again when the font has loaded', () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
    width = 900; window.innerWidth = 900;
    render(<Row />);
    expect(fit()).toBe('compact');
    needs = { full: 950, tight: 880, compact: 300 };
    act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
    expect(fit()).toBe('tight');
    Reflect.deleteProperty(document, 'fonts');
  });

  it('gives a small menu the menu button on a phone even if it would fit', () => {
    needs = { full: 200, tight: 150, compact: 100 };
    width = 500; window.innerWidth = 500;
    render(<Row />);
    expect(fit()).toBe('compact');
  });
});

/**
 * The header's parts arrive in any order on a page load, but are all there after a click. The
 * row is laid out by hand: every part has a width per step, and the observer fires when one changes.
 */
describe('useMenuFit when content, font and logo arrive in different orders', () => {
  type Arrived = { content: boolean; font: boolean; logo: boolean };
  const FONT_WIDER = 1.25; // the fallback font
  let arrived: Arrived;
  let menu: { loading: number; loaded: number };
  let logoWidth: { before: number; after: number };
  let fire: () => void;

  const partWidth = (part: string, step: MenuFit) => {
    const scale = step === 'full' ? 1 : 0.85;
    if (part === 'logo') return (arrived.logo ? logoWidth.after : logoWidth.before) * scale;
    if (part === 'button') return 40;
    return (arrived.content ? menu.loaded : menu.loading) * (arrived.font ? 1 : FONT_WIDER) * scale;
  };

  // `centred` = the logo in the middle: the menu sits in a child that grows, and only its content changes size.
  function Header({ contentKey, centred }: { contentKey: string; centred: boolean }) {
    const { rowRef, fit } = useMenuFit(contentKey);
    const menuPart = <div data-part="menu" data-step={fit} />;
    return (
      <div ref={rowRef} data-testid="row" data-fit={fit}>
        <div data-part="logo" data-step={fit} />
        {fit === 'compact' ? <div data-part="button" data-step={fit} />
          : centred ? <div style={{ flexGrow: 1 }}>{menuPart}</div> : menuPart}
      </div>
    );
  }

  beforeEach(() => {
    const observers = new Set<{ cb: () => void; seen: Map<Element, number> }>();
    const widthOf = (el: Element) => {
      const { part, step } = (el as HTMLElement).dataset;
      return part ? partWidth(part, step as MenuFit) : width; // a growing child has the width of the row
    };
    vi.stubGlobal('ResizeObserver', class {
      own: { cb: () => void; seen: Map<Element, number> };
      constructor(cb: () => void) { this.own = { cb, seen: new Map() }; observers.add(this.own); }
      observe(el: Element) { this.own.seen.set(el, widthOf(el)); }
      disconnect() { observers.delete(this.own); }
    });
    // Like the browser: only observers of an element whose size has changed are called.
    fire = () => {
      for (let round = 0; round < 10; round++) {
        const due = [...observers].filter((o) => [...o.seen].some(([el, w]) => widthOf(el) !== w));
        if (!due.length) return;
        for (const o of due) {
          for (const el of o.seen.keys()) o.seen.set(el, widthOf(el));
          act(() => o.cb());
        }
      }
      throw new Error('never settles');
    };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { width: widthOf(this) } as DOMRect;
    });
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
      const parts = Array.from(this.querySelectorAll('[data-part]'));
      return Math.max(width, parts.reduce((sum, el) => sum + widthOf(el), 0));
    });
    Object.defineProperty(document, 'fonts', { value: new EventTarget(), configurable: true });
  });
  afterEach(() => { Reflect.deleteProperty(document, 'fonts'); });

  const orders: (keyof Arrived)[][] = [
    ['content', 'font', 'logo'], ['content', 'logo', 'font'], ['font', 'content', 'logo'],
    ['font', 'logo', 'content'], ['logo', 'content', 'font'], ['logo', 'font', 'content'],
  ];
  const logos = { 'logo that takes no room until loaded': { before: 0, after: 150 }, 'logo narrower than what it replaces': { before: 300, after: 60 } };
  const cases = orders.flatMap((order) => Object.keys(logos).flatMap((logo) => [false, true].map((centred) => ({ order, logo, centred }))));

  it.each(cases)('$order, $logo, centred $centred: the same step as after a click', ({ order, logo, centred }) => {
    for (const w of [1024, 1280, 1600]) {
      for (const [loading, loaded] of [[0, 800], [700, 950], [1400, 900], [0, 1450], [1600, 700]]) {
        arrived = { content: false, font: false, logo: false };
        menu = { loading, loaded };
        logoWidth = logos[logo as keyof typeof logos];
        width = w; window.innerWidth = w;

        const { rerender, unmount } = render(<Header contentKey="loading" centred={centred} />);
        for (const what of order) {
          arrived = { ...arrived, [what]: true };
          if (what === 'content') rerender(<Header contentKey="loaded" centred={centred} />);
          fire();
          if (what === 'font') act(() => { document.fonts.dispatchEvent(new Event('loadingdone')); });
          fire();
        }
        const afterLoading = fit();
        unmount();

        // A click mounts a new header, with everything in place.
        const next = render(<Header contentKey="loaded" centred={centred} />);
        fire();
        expect(`${w}/${loading}/${loaded}: ${afterLoading}`).toBe(`${w}/${loading}/${loaded}: ${fit()}`);
        next.unmount();
      }
    }
  });

  it('settles when a part is loaded again at every step', () => {
    arrived = { content: true, font: true, logo: false };
    menu = { loading: 0, loaded: 1100 };
    logoWidth = { before: 0, after: 150 };
    width = 1024; window.innerWidth = 1024;
    let steps = 0;
    let last = '';
    render(<Header contentKey="a" centred={false} />);
    // The logo is gone whenever the step has changed, and then comes back.
    for (let i = 0; i < 40; i++) {
      if (fit() !== last) { last = fit()!; steps++; arrived.logo = false; } else arrived.logo = true;
      fire();
    }
    expect(steps).toBeLessThan(10);
    expect(fit()).toBe('compact');
  });
});
