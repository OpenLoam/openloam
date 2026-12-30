import { readFileSync } from 'node:fs';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPresetTokens } from '@/lib/designPresets';
import { DEFAULT_TOKENS, parseDesignTokens, type DesignTokens } from '@/lib/designTokens';

const theme = vi.hoisted(() => ({ tokens: null as unknown, isLoaded: true }));
vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => theme }));
import { MotionScope } from './MotionScope';
import { MotionWords } from './MotionWords';

let seen: (el: Element) => void = () => {};
class FakeObserver {
  constructor(cb: (e: { isIntersecting: boolean; target: Element }[]) => void) { seen = (target) => cb([{ isIntersecting: true, target }]); }
  observe() {} unobserve() {} disconnect() {}
}
let go: (to: string) => void = () => {};
const Go = () => { go = useNavigate(); return null; };
const show = (path = '/', children?: React.ReactNode) => render(
  <MemoryRouter initialEntries={[path]}>
    <section data-testid="toasts" aria-live="polite" />
    <section data-testid="list" data-motion-still />
    <section data-testid="top"><h1>Top</h1></section>
    <section data-testid="low"><a href="/x">Link</a><section data-testid="inner" /></section>
    {children}<MotionScope /><Go />
  </MemoryRouter>);
const state = (id: string) => screen.getByTestId(id).getAttribute('data-reveal');
const level = () => document.documentElement.getAttribute('data-motion');
const use = (motion?: DesignTokens['motion'], isLoaded = true) => { theme.tokens = { ...DEFAULT_TOKENS, motion }; theme.isLoaded = isLoaded; };

describe('motion', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { top: this.getAttribute('data-testid') === 'low' ? 5000 : 0 } as DOMRect;
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('is off without a level: no attribute and nothing marked', () => {
    use();
    show();
    expect([level(), state('top'), state('low')]).toEqual([null, null, null]);
  });

  it('waits only with sections below the screen, plays them once and leaves the visible ones alone', () => {
    vi.useFakeTimers();
    use('calm');
    show();
    expect([level(), state('top'), state('low'), state('inner'), state('toasts'), state('list')]).toEqual(['calm', 'done', 'wait', null, null, null]);
    seen(screen.getByTestId('low'));
    expect(state('low')).toBe('in');
    vi.advanceTimersByTime(3000);
    expect(state('low')).toBe('done');
  });

  it('shows a waiting section when something in it gets focus', () => {
    use('lively');
    show();
    act(() => screen.getByRole('link').focus());
    expect(state('low')).toBe('in');
  });

  it('plays a section that is added on the screen, such as the next page\'s hero', async () => {
    use('calm');
    show();
    const el = document.createElement('section');
    document.body.appendChild(el);
    await vi.waitFor(() => expect(el.getAttribute('data-reveal')).toBe('in'));
    el.remove();
  });

  it('is still in admin and on the participants\' pages, and leaves nothing hidden there', () => {
    use('calm');
    show();
    act(() => go('/admin'));
    expect([level(), state('low')]).toEqual([null, null]);
    act(() => go('/app/course/x'));
    expect(level()).toBeNull();
  });

  it('hides nothing in a browser without the observer', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    use('calm');
    show();
    expect(state('low')).toBeNull();
  });

  it('remembers the level until the theme has been fetched', () => {
    use('lively');
    show().unmount();
    use(undefined, false);
    show();
    expect(level()).toBe('lively');
    expect(render(<h2><MotionWords text="Two words" /></h2>).container.querySelectorAll('span')).toHaveLength(2);
  });

  it('keeps a heading in words one sentence, and plain text at the other levels', () => {
    use('lively');
    const { container, rerender } = render(<h1><MotionWords text="Learn to grow food" /></h1>);
    expect(screen.getByRole('heading', { name: 'Learn to grow food' }).querySelectorAll('span')).toHaveLength(4);
    use('calm');
    rerender(<h1><MotionWords text="Learn to grow food" /> </h1>);
    expect(container.querySelector('span')).toBeNull();
  });

  it('has every rule inside the query for screens without reduced motion', () => {
    const css = readFileSync('src/index.css', 'utf8');
    const start = css.indexOf('@media screen and (prefers-reduced-motion: no-preference)');
    expect(start).toBeGreaterThan(0);
    expect(css.slice(0, start).replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/data-motion|data-reveal/);
  });

  it('reads the level from the saved theme, and a preset keeps it', () => {
    const read = (motion: unknown) => parseDesignTokens(JSON.stringify({ ...DEFAULT_TOKENS, motion }));
    expect(read('lively').motion).toBe('lively');
    for (const bad of ['none', 'wild', 3, null, undefined]) expect(read(bad)).not.toHaveProperty('motion');
    expect(applyPresetTokens(read('calm'), DEFAULT_TOKENS).motion).toBe('calm');
    expect(applyPresetTokens(read('calm'), { ...DEFAULT_TOKENS, preset: 'custom:x' })).not.toHaveProperty('motion');
    expect(applyPresetTokens(DEFAULT_TOKENS, DEFAULT_TOKENS)).not.toHaveProperty('motion');
  });
});
