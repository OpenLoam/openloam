import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { allEnabled } from '@/modules/settings';

const upsert = vi.fn(async (_row: { key: string; value: string }) => ({ error: null }));
vi.mock('@/integrations/supabase/client', () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: async () => ({ data: [{ key: 'design_tokens', value: JSON.stringify({ v: 1, colors: { primary: '#123456' }, header: { style: 'dark' } }) }], error: null }),
    is: () => chain,
    // Read directly (campaigns), or in parts (own pages).
    order: () => Object.assign(Promise.resolve({ data: [], error: null }), chain),
    range: async () => ({ data: [
      { slug: 'more', lang: 'sv', title: 'Mer om oss', status: 'published' },
      { slug: 'more', lang: 'en', title: 'More about us', status: 'published' },
      { slug: 'plan', lang: 'sv', title: 'Planen', status: 'draft' },
    ], error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
    upsert: (row: { key: string; value: string }) => upsert(row),
  };
  return { supabase: { from: () => chain } };
});
vi.mock('@/hooks/useModules', () => ({
  useModules: () => ({ enabled: { ...allEnabled(), blog: false }, isPathEnabled: () => true, isLoaded: true }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MenuSettings } from './MenuSettings';

const renderEditor = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MenuSettings /></QueryClientProvider>);
};

describe('MenuSettings', () => {
  beforeEach(async () => {
    upsert.mockClear();
    await i18n.changeLanguage('sv');
  });

  it('shows the default menu and marks a disabled module', async () => {
    renderEditor();
    expect(await screen.findByTestId('menu-0')).toHaveTextContent('Tjänster');
    expect(screen.getByTestId('menu-4')).toHaveTextContent('Om');
    expect(screen.getByTestId('menu-2')).toHaveTextContent(/avstängd/);
  });

  it('moves, adds a sub-item and saves valid JSON', async () => {
    renderEditor();
    const save = await screen.findByRole('button', { name: 'Spara' });
    await vi.waitFor(() => expect(screen.getByTestId('menu-4')).toBeInTheDocument());
    expect(save).toBeDisabled(); // nothing changed

    fireEvent.click(within(screen.getByTestId('menu-4')).getByRole('button', { name: 'Flytta upp' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Lägg till underval' })[0]);
    // New sub-item: the first page in the page list (Hem) with its own label.
    const child = screen.getByTestId('menu-0-0');
    fireEvent.change(within(child).getByLabelText('Etikett (Svenska)'), { target: { value: 'Kontakta oss' } });
    await vi.waitFor(() => expect(save).not.toBeDisabled());

    fireEvent.click(save);
    await vi.waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    const row = upsert.mock.calls[0][0];
    expect(row.key).toBe('navigation');
    const saved = JSON.parse(row.value);
    expect(saved.v).toBe(1);
    expect(saved.items.map((i: { target: string }) => i.target)).toEqual(['services', 'courses', 'blog', 'about', 'community']);
    expect(saved.items[0].children).toEqual([{ type: 'page', target: 'home', label: { sv: 'Kontakta oss', en: '' } }]);
  });

  it('has a label for every language of the site, and saves it', async () => {
    renderEditor();
    const save = await screen.findByRole('button', { name: 'Spara' });
    await vi.waitFor(() => expect(screen.getByTestId('menu-4')).toBeInTheDocument());
    fireEvent.change(within(screen.getByTestId('menu-4')).getByLabelText('Etikett (Español)'), { target: { value: 'Sobre mí' } });
    fireEvent.click(save);
    await vi.waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    expect(JSON.parse(upsert.mock.calls[0][0].value).items[4].label).toEqual({ sv: '', en: '', es: 'Sobre mí' });
  });

  it('adds and removes menu items and saves an explicitly empty menu', async () => {
    renderEditor();
    await vi.waitFor(() => expect(screen.getByTestId('menu-4')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till menyval' }));
    expect(screen.getByTestId('menu-5')).toHaveTextContent('Hem');
    for (let k = 0; k < 6; k++) {
      fireEvent.click(within(screen.getByTestId('menu-0')).getByRole('button', { name: 'Ta bort' }));
    }
    expect(screen.getByText(/Menyn är tom/)).toBeInTheDocument();
    // The save button is unlocked only once the saved menu has been read.
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Spara' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await vi.waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    expect(JSON.parse(upsert.mock.calls[0][0].value)).toEqual({ v: 1, items: [] });
  });

  it('an own page can be chosen, and its titles become the labels', async () => {
    Element.prototype.scrollIntoView = () => {};
    renderEditor();
    const save = await screen.findByRole('button', { name: 'Spara' });
    await vi.waitFor(() => expect(screen.getByTestId('menu-4')).toBeInTheDocument());
    const about = within(screen.getByTestId('menu-4'));
    fireEvent.keyDown(about.getByLabelText('Mål'), { key: 'Enter' });
    expect(await screen.findByRole('option', { name: 'Planen (Utkast)' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('option', { name: 'Planen (Utkast)' }), { key: 'Enter' });
    expect(await about.findByText(i18n.t('admin:menu.pageHiddenHint'))).toBeInTheDocument();
    fireEvent.keyDown(about.getByLabelText('Mål'), { key: 'Enter' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'More about us' }), { key: 'Enter' });
    await vi.waitFor(() => expect(about.queryByText(i18n.t('admin:menu.pageHiddenHint'))).toBeNull());
    await vi.waitFor(() => expect(about.getByLabelText('Etikett (English)')).toHaveValue('More about us'));
    await vi.waitFor(() => expect(save).not.toBeDisabled());
    fireEvent.click(save);
    await vi.waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    expect(JSON.parse(upsert.mock.calls[0][0].value).items[4]).toEqual({ type: 'page', target: 'block:more', label: { sv: 'Mer om oss', en: 'More about us' } });
  });

  it('saves the header layout and link style without touching other theme fields', async () => {
    renderEditor();
    const save = await screen.findByRole('button', { name: 'Spara' });
    await vi.waitFor(() => expect(screen.getByTestId('menu-4')).toBeInTheDocument());
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Logga i mitten' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Bubbla' }));
    await vi.waitFor(() => expect(save).not.toBeDisabled());
    fireEvent.click(save);
    await vi.waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    const row = upsert.mock.calls[0][0];
    expect(row.key).toBe('design_tokens');
    const saved = JSON.parse(row.value);
    expect(saved.header).toEqual({ style: 'dark', layout: 'logoCenter', linkStyle: 'pill' });
    expect(saved.colors.primary).toBe('#123456');
  });
});
