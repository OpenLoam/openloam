import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['es', 'sv', 'en'], isLoaded: true, isSettled: true }) }));
vi.mock('@/hooks/useDefaultLanguage', () => ({ useDefaultLanguage: () => ({ defaultLanguage: 'es', isLoaded: true, isSettled: true }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'a' }, isAdmin: true }) }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
const writes: Record<string, unknown>[] = [];
vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'order']) chain[m] = () => chain;
  for (const m of ['insert', 'update']) chain[m] = (row: Record<string, unknown>) => { writes.push(row); return chain; };
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
  return { supabase: { from: () => chain, rpc: async () => ({ data: [], error: null }) } };
});

import { CourseDialog } from './CourseDialog';

type Props = Parameters<typeof CourseDialog>[0];
const open = (course: unknown) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><CourseDialog {...({ open: true, course, onClose: () => {}, onSaved: () => {}, onOpenChange: () => {} } as unknown as Props)} /></MemoryRouter>
  </QueryClientProvider>,
);
const language = () => screen.getByRole('combobox', { name: /language/i });
const save = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^(Save|Create)/ }));
  await waitFor(() => expect(writes).toHaveLength(1));
  return writes[0].language;
};

describe('the language of a course', () => {
  beforeEach(async () => { await i18n.changeLanguage('en'); writes.length = 0; });

  it('a new course starts in the default language', async () => {
    open(null);
    expect(language()).toHaveTextContent('Español');
    fireEvent.change(screen.getByLabelText('Course title'), { target: { value: 'Curso' } });
    expect(await save()).toBe('es');
  });

  it('a course keeps its language when it is saved, also one the site no longer offers', async () => {
    open({ id: 'c', title: 'Cours', slug: 'cours', language: 'fr', is_free: true, is_published: false, price_cents: 0 });
    expect(language()).toHaveTextContent('Français');
    expect(await save()).toBe('fr');
  });
});
