import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';
import { cleanLessonHtml } from '@/lib/courseExport/sanitize';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));

import { RichTextEditor } from './RichTextEditor';

it('placing the cursor is not an edit, typing is, and a new value from outside is shown without an edit', async () => {
  const onChange = vi.fn();
  const list = '<ul><li><p>one</p></li></ul>';
  const view = render(<RichTextEditor labelledBy="label" content={list} onChange={onChange} />);
  await waitFor(() => expect(document.querySelector('.ProseMirror')).not.toBeNull());
  const dom = document.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  act(() => { dom.editor.commands.setTextSelection(3); });
  expect(dom.editor.getHTML()).toBe(`${list}<p></p>`); // Tiptap's own last paragraph
  expect(onChange).not.toHaveBeenCalled();
  act(() => { dom.editor.commands.insertContent('x'); });
  expect(onChange).toHaveBeenCalledTimes(1);
  view.rerender(<RichTextEditor labelledBy="label" content="<p>Restored</p>" onChange={onChange} />);
  await waitFor(() => expect(dom.textContent).toBe('Restored'));
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('what is typed and removed again gives back exactly the text that was loaded', async () => {
  const onChange = vi.fn();
  const stored = '<p>Hello<br/>there</p><ul><li>one</li></ul>'; // not how tiptap writes it
  const view = render(<RichTextEditor labelledBy="label" content={stored} onChange={onChange} />);
  await waitFor(() => expect(document.querySelector('.ProseMirror')).not.toBeNull());
  const dom = document.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  act(() => { dom.editor.commands.insertContentAt(1, 'x'); });
  const typed = onChange.mock.lastCall![0];
  expect(typed).toContain('xHello');
  view.rerender(<RichTextEditor labelledBy="label" content={typed} onChange={onChange} />);
  act(() => { dom.editor.commands.deleteRange({ from: 1, to: 2 }); });
  expect(onChange).toHaveBeenLastCalledWith(stored);
  // The cursor stays: the text is not loaded anew when it comes back.
  const before = dom.editor.state.doc;
  view.rerender(<RichTextEditor labelledBy="label" content={stored} onChange={onChange} />);
  expect(dom.editor.state.doc).toBe(before);
});

it('a page on the site can be linked to, by its path', async () => {
  const onChange = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><RichTextEditor labelledBy="label" content="<p>Hello</p>" onChange={onChange} linkLanguage="en" /></QueryClientProvider>);
  await waitFor(() => expect(document.querySelector('.ProseMirror')).not.toBeNull());
  const dom = document.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  act(() => { dom.editor.commands.selectAll(); });
  fireEvent.click(screen.getByRole('button', { name: /^(Link|Länk)$/ }));
  const field = screen.getByRole('textbox', { name: /^(Link|Länk)$/ });
  expect(screen.getByRole('button', { name: /^(Choose a page|Välj en sida): / })).toBeInTheDocument();
  fireEvent.change(field, { target: { value: '/contact' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onChange.mock.lastCall![0]).toContain('href="/contact"');
  expect(cleanLessonHtml(onChange.mock.lastCall![0])).toContain('href="/contact"');
});
