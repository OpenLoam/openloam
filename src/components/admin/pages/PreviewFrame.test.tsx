import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { PreviewFrame } from './PreviewFrame';

const frame = () => screen.getByTitle('Preview of the page') as HTMLIFrameElement;
const doc = () => frame().contentDocument!;

async function show(onKeyDown = vi.fn(), surface = 'light') {
  const view = render(
    <PreviewFrame lang="en" surface={surface} onKeyDown={onKeyDown}>
      <a href="/kontakt">Link</a><form><button>Send</button></form>
    </PreviewFrame>,
  );
  fireEvent.load(frame());
  await waitFor(() => expect(doc().querySelector('a')).not.toBeNull());
  return view;
}

describe('PreviewFrame', () => {
  beforeEach(async () => { await i18n.changeLanguage('en'); });

  it('the frame gets the real width of the chosen device', async () => {
    await show();
    expect(frame().style.width).toBe('1024px');
    fireEvent.click(screen.getByRole('radio', { name: 'Mobile' }));
    expect(frame().style.width).toBe('375px');
    fireEvent.click(screen.getByRole('radio', { name: 'Tablet' }));
    expect(frame().style.width).toBe('768px');
  });

  it('follows the styles of the app, in the same order, and the surface', async () => {
    const theme = document.head.appendChild(document.createElement('style'));
    theme.textContent = ':root { --x: 1; }';
    await show(undefined, 'dark');
    const styles = () => [...doc().head.querySelectorAll('style')].map((s) => s.textContent);
    expect(styles()).toContain(':root { --x: 1; }');
    expect(doc().documentElement.dataset.surface).toBe('dark');
    await act(async () => {
      theme.textContent = ':root { --x: 2; }';
      document.head.prepend(Object.assign(document.createElement('style'), { textContent: 'b { color: red; }' }));
    });
    await waitFor(() => expect(styles()).toEqual([...document.head.querySelectorAll('style')].map((s) => s.textContent)));
    await act(async () => { theme.remove(); });
    await waitFor(() => expect(styles()).not.toContain(':root { --x: 2; }'));
  });

  it('lets the pointer through while something is dragged', () => {
    const view = (drag: boolean) => <PreviewFrame lang="en" onKeyDown={vi.fn()} ignorePointer={drag}><p>x</p></PreviewFrame>;
    const { rerender } = render(view(true));
    expect(frame().style.pointerEvents).toBe('none');
    rerender(view(false));
    expect(frame().style.pointerEvents).toBe('');
  });

  it('links and forms do nothing, and key presses reach the editor', async () => {
    const onKeyDown = vi.fn();
    await show(onKeyDown);
    // fireEvent gives false when the default action was prevented.
    expect(fireEvent.click(doc().querySelector('a')!)).toBe(false);
    expect(fireEvent.submit(doc().querySelector('form')!)).toBe(false);
    fireEvent.keyDown(doc().body, { key: 'z', ctrlKey: true });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });
});
