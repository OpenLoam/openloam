import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

const db = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  updates: [] as Record<string, unknown>[],
  finishSave: null as null | (() => void),
}));

vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => true, isPathEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useCampaign', () => ({ useCampaign: () => ({ data: null, isError: false }) }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        // The list of own pages, for the check of links.
        const list = { is: () => list, order: () => list, range: async () => ({ data: [{ slug: 'plan', lang: 'en', title: 'Plan', status: 'draft' }], error: null }) };
        return { ...list, eq: () => ({ single: async () => ({ data: structuredClone(db.row), error: null }) }) };
      },
      update: (payload: Record<string, unknown>) => ({
        eq: () => ({ select: () => ({ single: () => new Promise((resolve) => {
          db.finishSave = () => {
            db.updates.push(payload);
            db.row = { ...db.row, ...payload };
            resolve({ data: structuredClone(db.row), error: null });
          };
        }) }) }),
      }),
    }),
  },
}));

import { PageEditor } from './PageEditor';

const heading = () => screen.getByLabelText('Heading') as HTMLInputElement;
const typeHeading = (value: string) => fireEvent.change(heading(), { target: { value } });
// First: the rich text editor has buttons of its own with the same names.
const undo = () => screen.getAllByRole('button', { name: 'Undo' })[0];
const redo = () => screen.getAllByRole('button', { name: 'Redo' })[0];
const off = (b: HTMLElement) => b.getAttribute('aria-disabled') === 'true';
const unsaved = () => screen.queryByText('Unsaved changes') !== null;

async function open() {
  const client = new QueryClient();
  /** `n`: a new number is a new editor, as when the page is opened again. */
  const editor = (n: number) => (
    <QueryClientProvider client={client}>
      <MemoryRouter><PageEditor key={n} pageId="p1" onClose={() => {}} /></MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(editor(1));
  await waitFor(() => expect(heading().value).toBe('First'));
  return { reopen: () => view.rerender(editor(2)) };
}
const wait = (ms: number) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
async function finishSave() {
  await act(async () => { db.finishSave!(); });
  await wait(20);
}
const savedHero = () => (db.row.blocks as { blocks: { props: { title: string; subtitle: string } }[] }).blocks[0].props;

describe('undo in the page editor', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    db.updates = [];
    db.row = {
      id: 'p1', title: 'Page', slug: 'page', lang: 'en', status: 'draft', seo_title: null, seo_description: null, og_image_url: null,
      blocks: { v: 2, blocks: [{ id: 'h', type: 'hero', props: { title: 'First' } }, { id: 't', type: 'text', props: { html: '<p>Text</p><ul><li><p>x</p></li></ul>' } }] },
    };
  });

  it('marks a block whose link goes to a page that visitors cannot open, without stopping it from being published', async () => {
    db.row = {
      ...db.row,
      blocks: { v: 2, blocks: [
        { id: 'h', type: 'hero', props: { title: 'First', ctaHref: '/contact' } },
        { id: 't', type: 'text', props: { html: '<p><a href="/page/plan">Plan</a></p>' } },
      ] },
    };
    await open();
    const marks = await screen.findAllByLabelText('Has warnings');
    expect(marks).toHaveLength(1);
    expect(marks[0].closest('li')).toHaveTextContent('Text');
    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
  });

  it('opens clean, and undo/redo restore the form', async () => {
    await open();
    expect([off(undo()), off(redo()), unsaved()]).toEqual([true, true, false]);
    typeHeading('Second');
    expect(unsaved()).toBe(true);
    fireEvent.click(undo());
    await waitFor(() => expect(heading().value).toBe('First'));
    expect([off(undo()), off(redo()), unsaved()]).toEqual([true, false, false]);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(heading().value).toBe('Second'));
    expect(unsaved()).toBe(true);
  });

  it('leaves the shortcut in a text field and in a dialog alone', async () => {
    await open();
    typeHeading('Second');
    fireEvent.keyDown(heading(), { key: 'z', ctrlKey: true });
    const dialog = document.body.appendChild(document.createElement('button'));
    fireEvent.keyDown(dialog, { key: 'z', ctrlKey: true });
    dialog.remove();
    expect(heading().value).toBe('Second');
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(heading().value).toBe('First'));
  });

  it('a removed block comes back and is selected', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Hero' }));
    expect(screen.queryByLabelText('Heading')).toBeNull();
    fireEvent.click(undo());
    await waitFor(() => expect(heading().value).toBe('First'));
    expect(unsaved()).toBe(false);
  });

  it('saving keeps the history, edits made meanwhile, and what is unsaved is found by comparison', async () => {
    await open();
    typeHeading('Saved');
    save();
    typeHeading('Later');
    await finishSave();
    expect(((db.updates[0].blocks as { blocks: { props: { title: string } }[] }).blocks[0]).props.title).toBe('Saved');
    expect(heading().value).toBe('Later');
    expect(unsaved()).toBe(true);
    fireEvent.click(undo());
    await waitFor(() => expect(heading().value).toBe('Saved'));
    expect(unsaved()).toBe(false);
    fireEvent.click(undo());
    await waitFor(() => expect(heading().value).toBe('First'));
    expect(unsaved()).toBe(true);
    fireEvent.click(redo());
    expect(unsaved()).toBe(false);
  });

  it.each(['after', 'during'])('opened again right %s a save: the next save keeps the first one', async (when) => {
    const { reopen } = await open();
    typeHeading('First save');
    save();
    if (when === 'after') await act(async () => { db.finishSave!(); });
    reopen();
    if (when === 'during') {
      await wait(20);
      expect(screen.queryByLabelText('Heading')).toBeNull(); // waits instead of showing the old row
      await finishSave();
    }
    await waitFor(() => expect(heading().value).toBe('First save'));
    fireEvent.change(screen.getByLabelText('Subheading'), { target: { value: 'Second save' } });
    await wait(20);
    save();
    await finishSave();
    expect(savedHero()).toMatchObject({ title: 'First save', subtitle: 'Second save' });
  });

  it('covers the page settings and opens them', async () => {
    await open();
    const settings = screen.getByRole('button', { name: 'Page settings' });
    fireEvent.click(settings);
    fireEvent.change(screen.getByLabelText('Page title'), { target: { value: 'New title' } });
    fireEvent.click(settings);
    fireEvent.click(undo());
    await waitFor(() => expect((screen.getByLabelText('Page title') as HTMLInputElement).value).toBe('Page'));
    expect(unsaved()).toBe(false);
  });

  it('selecting a rich text block makes no step', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /^Text/ }));
    await waitFor(() => expect(document.querySelector('.ProseMirror')?.textContent).toBe('Textx'));
    expect([off(undo()), unsaved()]).toEqual([true, false]);
  });
});
