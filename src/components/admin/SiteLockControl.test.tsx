import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const saved = vi.hoisted(() => [] as { title: string | null; message: string | null; enabled: boolean }[]);
vi.mock('@/integrations/supabase/client', () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: null }),
    upsert: async (row: { value: string }) => { saved.push(JSON.parse(row.value)); return { error: null }; },
  };
  return { supabase: { from: () => chain } };
});
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ siteUrl: 'https://example.com' }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// jsdom lacks scrollIntoView.
Element.prototype.scrollIntoView = vi.fn();

import { SiteLockControl } from './SiteLockControl';
import { SITE_LOCK_QUERY_KEY } from '@/hooks/useSiteLock';
import type { SiteLock } from '@/lib/siteLock';

describe('SiteLockControl', () => {
  afterEach(() => i18n.changeLanguage('sv'));

  it('shows the just-created preview link and keeps it after saving', async () => {
    await i18n.changeLanguage('sv');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><SiteLockControl /></QueryClientProvider>);

    fireEvent.click(await screen.findByText('Sajten är öppen'));
    const create = await screen.findByRole('button', { name: /Skapa/ });
    await vi.waitFor(() => expect(create).not.toBeDisabled());
    fireEvent.click(create);

    expect(await screen.findByText(/\/forhandsvisning\/[A-Za-z0-9_-]+$/)).toBeInTheDocument();
    // In the browser the React Query update reaches the component only after
    // the link has been shown — simulate that: new data must not reset the link.
    await act(async () => {
      const cur = qc.getQueryData<SiteLock>(SITE_LOCK_QUERY_KEY)!;
      qc.setQueryData(SITE_LOCK_QUERY_KEY, { ...cur, enabled: !cur.enabled });
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(screen.getByText(/\/forhandsvisning\//)).toBeInTheDocument();
  });

  describe('the standard text is not saved, so it follows each visitor\'s language', () => {
    const openDialog = async () => {
      saved.length = 0;
      await i18n.changeLanguage('en');
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={qc}><SiteLockControl /></QueryClientProvider>);
      fireEvent.click(await screen.findByText('The site is open'));
      await vi.waitFor(() => expect(screen.getByRole('switch')).not.toBeDisabled());
      expect(screen.getByDisplayValue('We will be back soon')).toBeInTheDocument();
    };
    const last = () => vi.waitFor(() => { expect(saved).toHaveLength(1); return saved[0]; });

    it('when the site is closed', async () => {
      await openDialog();
      fireEvent.click(screen.getByRole('switch'));
      expect(await last()).toMatchObject({ enabled: true, title: null, message: null });
    });

    it('when only the heading has been edited', async () => {
      await openDialog();
      const title = screen.getByDisplayValue('We will be back soon');
      const save = screen.getByRole('button', { name: i18n.t('admin:siteLock.saveText') });
      fireEvent.change(title, { target: { value: 'Moving' } });
      fireEvent.change(title, { target: { value: 'We will be back soon' } });
      expect(save).toBeDisabled(); // back to the standard text
      fireEvent.change(title, { target: { value: 'Closed for a week' } });
      fireEvent.click(save);
      expect(await last()).toMatchObject({ enabled: false, title: 'Closed for a week', message: null });
    });
  });

  it('is shown in English when admin has chosen English', async () => {
    await i18n.changeLanguage('en');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><SiteLockControl /></QueryClientProvider>);

    fireEvent.click(await screen.findByText('The site is open'));
    expect(await screen.findByText('Close the site temporarily')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create/ })).toBeInTheDocument();
  });
});
