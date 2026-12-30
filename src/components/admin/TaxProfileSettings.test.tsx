import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { parseTaxProfile } from '@/lib/taxProfile';

const upsert = vi.fn(async (_row: { key: string; value: string }) => ({ error: null }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ upsert: (row: { key: string; value: string }) => upsert(row) }) } }));
const profile = parseTaxProfile(JSON.stringify({ v: 1, name: { sv: 'moms', en: 'VAT', fr: 'TVA' } }));
vi.mock('@/hooks/useTaxProfile', () => ({ TAX_PROFILE_QUERY_KEY: ['tax-profile'], useTaxProfile: () => ({ taxProfile: profile, isLoaded: true }) }));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['de'] }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { TaxProfileSettings } from './TaxProfileSettings';

describe('the tax name in the tax profile', () => {
  beforeEach(async () => { upsert.mockClear(); await i18n.changeLanguage('en'); });

  it('has a field for each language the site offers and for English, and keeps the other names', async () => {
    render(<QueryClientProvider client={new QueryClient()}><TaxProfileSettings /></QueryClientProvider>);
    expect(screen.getByLabelText('Tax name (English)')).toHaveValue('VAT');
    // Not offered: shown when somebody has written a name of their own, not for the ready-made Swedish one
    expect(screen.getByLabelText('Tax name (Français)')).toHaveValue('TVA');
    expect(screen.queryByLabelText('Tax name (Svenska)')).toBeNull();
    fireEvent.change(screen.getByLabelText('Tax name (Deutsch)'), { target: { value: 'MwSt.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    expect(JSON.parse(upsert.mock.calls[0][0].value).name).toEqual({ sv: 'moms', en: 'VAT', de: 'MwSt.', fr: 'TVA' });
  });
});
