import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { DEFAULT_MODULE_SETTINGS } from '@/modules/settings';

let invoicedCount = 0;
const upsert = vi.fn(async () => ({ error: null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => table === 'admin_settings'
      ? { upsert }
      : {
        select: () => ({
          eq: () => ({
            // Instructor fees must not be counted: only calls with exactly that filter give the count.
            neq: async (col: string, val: string) => (col === 'kind' && val === 'instructor_fee'
              ? { count: invoicedCount, error: null }
              : { count: null, error: { message: 'saknar filter' } }),
          }),
        }),
      },
  },
}));
vi.mock('@/hooks/useModules', () => ({
  MODULES_QUERY_KEY: ['modules'],
  useModules: () => ({ settings: DEFAULT_MODULE_SETTINGS, isLoaded: true }),
}));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ discordGuildId: '', bookingUrl: '' }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ModuleSettings } from './ModuleSettings';

function renderIt() {
  return render(
    <QueryClientProvider client={new QueryClient()}><ModuleSettings /></QueryClientProvider>,
  );
}

describe('ModuleSettings: the payments module and unpaid invoices', () => {
  beforeEach(async () => { upsert.mockClear(); await i18n.changeLanguage('sv'); });

  it('warns with a count and does not turn off until confirmed', async () => {
    invoicedCount = 2;
    renderIt();
    fireEvent.click(document.getElementById('module-payments') as HTMLElement);
    expect(await screen.findByText('Det finns obetalda fakturor')).toBeInTheDocument();
    expect(screen.getByText(/Det finns 2 obetalda fakturor/)).toBeInTheDocument();
    expect(upsert).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stäng av ändå' }));
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
  });

  it('Avbryt saves nothing', async () => {
    invoicedCount = 1;
    renderIt();
    fireEvent.click(document.getElementById('module-payments') as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Avbryt' }));
    expect(upsert).not.toHaveBeenCalled();
  });

  it('no unpaid invoices ⇒ no warning, saves directly', async () => {
    invoicedCount = 0;
    renderIt();
    fireEvent.click(document.getElementById('module-payments') as HTMLElement);
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Det finns obetalda fakturor')).not.toBeInTheDocument();
  });

  it('English text', async () => {
    await i18n.changeLanguage('en');
    invoicedCount = 1;
    renderIt();
    fireEvent.click(document.getElementById('module-payments') as HTMLElement);
    expect(await screen.findByText('There are unpaid invoices')).toBeInTheDocument();
    expect(screen.getByText(/There is 1 unpaid invoice /)).toBeInTheDocument();
  });
});
