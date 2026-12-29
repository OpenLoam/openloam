import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

let enabled = ['sv', 'en'];
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled, isLoaded: true, isSettled: true }) }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));
vi.mock('@/components/admin/blog/BlogTransfer', () => ({ BlogExportButton: () => null, BlogImportButton: () => null }));
vi.mock('@/components/admin/blog/BlogRedirects', () => ({ BlogRedirectsButton: () => null }));

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
let writeError: { code: string; message: string } | null = null;
let tables: Record<string, unknown[]> = {};
const writes: { table: string; kind: string; row: Record<string, unknown> }[] = [];
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order', 'in']) chain[m] = () => chain;
      let error: typeof writeError = null;
      for (const kind of ['insert', 'update']) chain[kind] = (row: Record<string, unknown>) => { writes.push({ table, kind, row }); error = writeError; return chain; };
      chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: tables[table] ?? [], error }).then(ok);
      return chain;
    },
  },
}));

import { BlogTab } from './BlogTab';

const TAGS = [
  { id: 't1', name: 'Zen', name_en: null, slug: 'zen', sort_order: 0, lang: null },
  { id: 't2', name: 'Resor', name_en: null, slug: 'resor', sort_order: 1, lang: 'sv' },
  { id: 't3', name: 'Travel', name_en: null, slug: 'travel', sort_order: 2, lang: 'en' },
];
const withoutLang = () => TAGS.map(({ lang: _lang, ...t }) => t);

const open = async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><BlogTab /></MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('Zen');
};
const languageChoice = () => screen.queryByRole('combobox', { name: 'Language of the tag' });
const addTag = async (name: string) => {
  fireEvent.change(screen.getByPlaceholderText(/New tag/), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  return writes[0].row;
};
const editFirstTag = async () => {
  fireEvent.click(screen.getAllByTitle('Edit tag')[0]);
  await screen.findByRole('dialog');
};

describe('Language of blog tags in admin', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    enabled = ['sv', 'en'];
    tables = { blog_tags: TAGS, blog_posts: [] };
    writes.length = 0;
    writeError = null;
    toastError.mockClear();
  });

  it('a new tag gets the chosen language, and none for all languages', async () => {
    await open();
    fireEvent.change(languageChoice()!, { target: { value: 'en' } });
    expect(await addTag('Food')).toMatchObject({ name: 'Food', slug: 'food', lang: 'en' });
    writes.length = 0;
    fireEvent.change(languageChoice()!, { target: { value: '' } });
    expect(await addTag('Music')).not.toHaveProperty('lang');
  });

  it('the language can be changed on an existing tag', async () => {
    await open();
    await editFirstTag();
    fireEvent.change(languageChoice()!, { target: { value: 'sv' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ table: 'blog_tags', kind: 'update', row: { name: 'Zen', lang: 'sv' } });
    // Shared links to the tag (?tag=zen) keep working.
    expect(writes[0].row).not.toHaveProperty('slug');
  });

  it('offers the languages of the site, plus the current one of the tag', async () => {
    enabled = ['sv', 'en', 'de'];
    tables.blog_tags = [{ ...TAGS[0], lang: 'fi' }];
    await open();
    const codes = () => [...(languageChoice() as HTMLSelectElement).options].map((o) => o.value);
    expect(codes()).toEqual(['', 'sv', 'en', 'de']);
    await editFirstTag();
    expect(codes()).toEqual(['', 'sv', 'en', 'de', 'fi']);
  });

  it('a name that is taken gives a readable message, for a new tag and a renamed one', async () => {
    writeError = { code: '23505', message: 'duplicate key value violates unique constraint' };
    await open();
    await addTag('Resor!');
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/"Resor" already has this name.*"All languages"/)));
    toastError.mockClear();
    await editFirstTag();
    fireEvent.change(screen.getByLabelText('Name (Svenska)'), { target: { value: 'Travel' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/"Travel" already has this name/)));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('no choice on a site with one language', async () => {
    enabled = ['en'];
    await open();
    expect(languageChoice()).toBeNull();
    await editFirstTag();
    expect(languageChoice()).toBeNull();
  });

  it('before the migration there is no choice and nothing about the column is saved', async () => {
    tables.blog_tags = withoutLang();
    await open();
    await waitFor(() => expect(languageChoice()).toBeNull());
    await editFirstTag();
    expect(languageChoice()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].row).not.toHaveProperty('lang');
  });

  it('the post dialog offers the tags of the language and keeps a chosen one with a note', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /New post/ }));
    const dialog = within(await screen.findByRole('dialog'));
    // A new post starts in the site's default language.
    expect(dialog.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(dialog.getByRole('button', { name: 'Svenska' }));
    expect(dialog.getByRole('button', { name: 'Zen' })).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: /Travel/ })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Resor' }));
    expect(dialog.queryByText(/do not belong to the language/)).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: /English/ }));
    expect(dialog.getByRole('button', { name: 'Travel' })).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Resor (Svenska)' })).toBeInTheDocument();
    expect(dialog.getByText(/do not belong to the language/)).toBeInTheDocument();
  });
});
