import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

let enabled = ['sv', 'en', 'xx'];
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled, isLoaded: true, isSettled: true }) }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/RichTextEditor', () => ({
  RichTextEditor: ({ content, onChange }: { content: string; onChange: (v: string) => void }) =>
    <textarea aria-label="body" value={content} onChange={(e) => onChange(e.target.value)} />,
}));

let tables: Record<string, unknown[]> = {};
const writes: { table: string; kind: string; row: Record<string, unknown> }[] = [];
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const result = { data: tables[table] ?? [], error: null };
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order', 'in']) chain[m] = () => chain;
      for (const kind of ['insert', 'update']) chain[kind] = (row: Record<string, unknown>) => { writes.push({ table, kind, row }); return chain; };
      chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok);
      return chain;
    },
  },
}));

import { ServicesTab } from './ServicesTab';

const open = async (name: RegExp) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><ServicesTab /></MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: /New service/ });
  fireEvent.click(await screen.findByRole('button', { name }));
  return screen.findByRole('dialog');
};
const title = () => screen.getByLabelText('Title') as HTMLInputElement;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const save = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  return writes[0].row;
};

describe('Service form in several languages', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    enabled = ['sv', 'en', 'xx'];
    tables = { services: [], service_categories: [] };
    writes.length = 0;
  });

  it('has one tab per language and saves each text in its place', async () => {
    await open(/New service/);
    type(title(), 'Samtal');
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(title()).toHaveValue('');
    type(title(), 'Talk');
    fireEvent.click(screen.getByRole('button', { name: 'xx' }));
    expect(title().placeholder).toBe('Talk');
    type(title(), 'Gespräch');
    type(screen.getByLabelText('body'), '<p>Text</p>');
    const row = await save();
    expect(row).toMatchObject({
      title: 'Samtal', title_en: 'Talk', slug: 'samtal', body: null,
      translations: { xx: { title: 'Gespräch', body: '<p>Text</p>' } },
    });
  });

  it('without Swedish the base column follows, and without other languages the column is not mentioned', async () => {
    enabled = ['en'];
    await open(/New service/);
    expect(screen.queryByRole('group', { name: 'Language of the texts' })).toBeNull();
    type(title(), 'Talk');
    const row = await save();
    expect(row).toMatchObject({ title: 'Talk', title_en: 'Talk', slug: 'talk' });
    expect(row).not.toHaveProperty('translations');
  });
});
