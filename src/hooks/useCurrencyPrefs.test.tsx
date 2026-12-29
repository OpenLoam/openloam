import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { DEFAULT_TAX_PROFILE, companyNetPriceCents, type TaxProfile } from '@/lib/taxProfile';

let mockProfile: TaxProfile = DEFAULT_TAX_PROFILE;
let mockShowVat = true;
let mockStoredCurrency: string | null = 'SEK';
let mockSiteLanguage: 'sv' | 'en' = 'sv';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/hooks/useDefaultLanguage', () => ({
  useDefaultLanguage: () => ({ defaultLanguage: mockSiteLanguage, isLoaded: true }),
}));
vi.mock('@/hooks/useTaxProfile', () => ({
  useTaxProfile: () => ({ taxProfile: mockProfile, isLoaded: true }),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.single = () => Promise.resolve({
        data: { preferred_currency: mockStoredCurrency, show_vat: mockShowVat }, error: null,
      });
      return chain;
    },
  },
}));

import { defaultDisplayCurrency, useCurrencyPrefs } from './useCurrencyPrefs';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

// The number is formatted with spaces/nbsp depending on locale; compare on digits.
const digits = (s: string) => s.replace(/\D/g, '');

async function prefs(showVat: boolean) {
  mockShowVat = showVat;
  const { result } = renderHook(() => useCurrencyPrefs(), { wrapper });
  await waitFor(() => expect(result.current.showVat).toBe(showVat));
  return result.current;
}

describe('formatPrice and incl./excl. tax', () => {
  beforeEach(() => { mockProfile = DEFAULT_TAX_PROFILE; mockShowVat = true; });

  it('default: private price unchanged (incl. is shown as is, excl. is divided by 1.25)', async () => {
    expect(digits((await prefs(true)).formatPrice(12500, 'SEK', 'sv'))).toBe('125');
    const p = await prefs(false);
    expect(digits(p.formatPrice(12500, 'SEK', 'sv'))).toBe('100');
  });

  it('company price (excl.) is not divided a second time when "show excl. VAT" is on', async () => {
    const p = await prefs(false);
    const out = p.formatPrice(10000, 'SEK', 'sv', 'excl');
    expect(digits(out)).toBe('100');
    expect(out).toContain('exkl.');
    expect(out).toMatch(/\u00a0exkl\.\u00a0moms$/);
    expect(p.formatPrice(10000, 'SEK', 'en', 'excl')).toMatch(/\u00a0excl\.\u00a0VAT$/);
  });

  it('company price (excl.) is grossed up when prices are shown incl. VAT', async () => {
    const p = await prefs(true);
    expect(digits(p.formatPrice(10000, 'SEK', 'sv', 'excl'))).toBe('125');
  });

  it('prices excl. in the profile: private price unchanged at excl., grossed up at incl.', async () => {
    mockProfile = { ...DEFAULT_TAX_PROFILE, pricesIncludeTax: false };
    expect(digits((await prefs(false)).formatPrice(10000, 'SEK', 'sv'))).toBe('100');
    expect(digits((await prefs(true)).formatPrice(10000, 'SEK', 'sv'))).toBe('125');
  });

  it('no tax ⇒ the amount is shown unchanged regardless of basis', async () => {
    mockProfile = { ...DEFAULT_TAX_PROFILE, registered: false };
    const p = await prefs(false);
    expect(digits(p.formatPrice(10000, 'SEK', 'sv', 'excl'))).toBe('100');
    expect(digits(p.formatPrice(10000, 'SEK', 'sv', 'incl'))).toBe('100');
    expect(p.formatPrice(10000, 'SEK', 'sv', 'excl')).not.toContain('exkl.');
  });

  it('company without own price: the net from the private price is shown as the same amount the private customer sees', async () => {
    const net = companyNetPriceCents(12500, null, DEFAULT_TAX_PROFILE)!;
    const p = await prefs(true);
    expect(p.formatPrice(net, 'SEK', 'sv', 'excl')).toBe(p.formatPrice(12500, 'SEK', 'sv'));
  });
});

describe('display currency when none is chosen', () => {
  beforeEach(() => {
    mockStoredCurrency = 'SEK';
    mockSiteLanguage = 'sv';
  });

  it('follows the site language: EUR for English, SEK for Swedish', () => {
    expect(defaultDisplayCurrency('en')).toBe('EUR');
    expect(defaultDisplayCurrency('sv')).toBe('SEK');
  });

  it('uses the site default when the profile has no currency (NULL)', async () => {
    mockStoredCurrency = null;
    mockSiteLanguage = 'en';
    const { result } = renderHook(() => useCurrencyPrefs(), { wrapper });
    await waitFor(() => expect(result.current.currency).toBe('EUR'));
  });

  it('keeps a chosen currency regardless of the site language', async () => {
    mockStoredCurrency = 'SEK';
    mockSiteLanguage = 'en';
    const { result } = renderHook(() => useCurrencyPrefs(), { wrapper });
    // Wait for the profile query, then check it still says SEK
    await waitFor(() => expect(result.current.currency).toBe('SEK'));
  });
});
