import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RouteAnnouncer, SAME_TITLE_MS, SETTLE_MS } from './RouteAnnouncer';
import { SkipLink } from './SkipLink';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

let go: NavigateFunction;
function Page() {
  go = useNavigate();
  return null;
}
const region = (container: HTMLElement) => container.querySelector('[aria-live]')!;
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  document.title = 'First';
});
afterEach(() => { vi.useRealTimers(); });

it('says the title of the page the visitor went to, but not of the first one', async () => {
  const { container } = render(<MemoryRouter><RouteAnnouncer /><Page /></MemoryRouter>);
  await wait(SAME_TITLE_MS);
  expect(region(container).textContent).toBe('');

  act(() => go('/courses'));
  document.title = 'Loading';
  await wait(SETTLE_MS / 2);
  document.title = 'Courses';
  await wait(SETTLE_MS);
  expect(region(container).textContent).toBe('Courses');
});

it('says the title also when it is the same as before', async () => {
  const { container } = render(<MemoryRouter><RouteAnnouncer /><Page /></MemoryRouter>);
  act(() => go('/other'));
  await wait(SAME_TITLE_MS);
  expect(region(container).textContent).toBe('First');
});

it('says the title again when the next page has the same one', async () => {
  const { container } = render(<MemoryRouter><RouteAnnouncer /><Page /></MemoryRouter>);
  for (const path of ['/lesson/1', '/lesson/2']) {
    act(() => go(path));
    // Only a change in the region is read out, so it must be emptied in between.
    expect(region(container).textContent).toBe('');
    await wait(SAME_TITLE_MS);
    expect(region(container).textContent).toBe('First');
  }
});

it('the skip link moves the focus to <main>', () => {
  render(<><SkipLink /><main>Content</main></>);
  act(() => screen.getByRole('link', { name: 'skipToContent' }).click());
  expect(screen.getByRole('main')).toHaveFocus();
});
