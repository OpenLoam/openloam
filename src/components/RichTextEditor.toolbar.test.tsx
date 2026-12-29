import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
import { RichTextEditor } from './RichTextEditorImpl';

// Enter and Space on a focused button give a click, never a mousedown.
describe('the text editor\'s toolbar', () => {
  beforeAll(async () => {
    // jsdom has no layout, which the editor asks for when it scrolls to the cursor.
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
    await i18n.loadNamespaces('admin');
    await i18n.changeLanguage('en');
  });
  const t = (key: string) => i18n.t(`admin:editor.${key}`);

  it('every button has a name and acts on click, also the one that opens the link field', async () => {
    const onChange = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><RichTextEditor labelledBy="label" content="<p>Hello</p>" onChange={onChange} /></QueryClientProvider>);
    const group = await screen.findByRole('group', { name: t('toolbar') });
    for (const button of group.querySelectorAll('button')) expect(button.getAttribute('aria-label') || button.textContent?.trim()).toBeTruthy();

    const h2 = screen.getByRole('button', { name: t('h2') });
    expect(h2.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(h2);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('<h2>Hello</h2>')));
    await waitFor(() => expect(screen.getByRole('button', { name: t('h2') }).getAttribute('aria-pressed')).toBe('true'));

    fireEvent.click(screen.getByRole('button', { name: t('link') }));
    const address = await screen.findByRole('textbox', { name: t('link') });
    expect(document.activeElement).toBe(address);
  });

  it('a mouse press does nothing by itself and keeps the selection in the text', async () => {
    const onChange = vi.fn();
    render(<RichTextEditor labelledBy="label" content="<p>Hello</p>" onChange={onChange} />);
    const h2 = await screen.findByRole('button', { name: t('h2') });
    const press = createEvent.mouseDown(h2);
    fireEvent(h2, press);
    expect(press.defaultPrevented).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });
});
