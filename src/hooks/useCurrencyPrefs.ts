import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import i18n from '@/i18n';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import type { Language } from '@/contexts/languageContextValue';
import { formatCurrency } from '@/lib/formatDate';
import { useTaxProfile } from '@/hooks/useTaxProfile';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import type { AppLanguage } from '@/lib/languages';
import { convertTaxBasis, profileBasis, taxApplies, taxName, type PriceBasis } from '@/lib/taxProfile';

// Static approximate exchange rate – update as needed
const SEK_PER_EUR = 11.5;

export type PreferredCurrency = 'SEK' | 'EUR';

/**
 * The display currency when the visitor has not chosen one (not logged in, or
 * profiles.preferred_currency is NULL): EUR on an English-language site, SEK on a Swedish one.
 */
export function defaultDisplayCurrency(siteLanguage: AppLanguage): PreferredCurrency {
  return siteLanguage === 'sv' ? 'SEK' : 'EUR';
}

export interface CurrencyPrefs {
  currency: PreferredCurrency;
  showVat: boolean;
  /**
   * Formats a price (in öre) taking the currency and VAT setting into account. `basis` says whether
   * the amount is already incl. or excl. tax; omitted ⇒ the same as the profile's prices
   * (`pricesIncludeTax`). Company prices (excl.) should be given with `'excl'`.
   */
  formatPrice: (priceCents: number, storedCurrency: string, lang: Language, basis?: PriceBasis) => string;
  /** Amount (in öre) without tax conversion, currency only: ≈ in the chosen currency when it differs from the stored one. */
  formatAmount: (amountCents: number, storedCurrency: string, lang: Language) => string;
  /** True when amounts in `storedCurrency` are shown converted (≈) in the visitor's chosen currency. */
  isConverted: (storedCurrency: string) => boolean;
  setCurrency: (c: PreferredCurrency) => void;
  setShowVat: (v: boolean) => void;
  saving: boolean;
}

export function useCurrencyPrefs(): CurrencyPrefs {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { taxProfile } = useTaxProfile();
  const { defaultLanguage } = useDefaultLanguage();

  const { data } = useQuery({
    queryKey: ['currency-prefs', user?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from('profiles')
        .select('preferred_currency, show_vat')
        .eq('id', user!.id)
        .single();
      return data;
    },
    enabled: !!user?.id,
  });

  const { mutate: updatePrefs, isPending: saving } = useMutation({
    mutationFn: async (updates: { preferred_currency?: string; show_vat?: boolean }) => {
      if (!user?.id) return;
      await supabase.from('profiles').update(updates).eq('id', user.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['currency-prefs', user?.id] });
    },
  });

  const stored = data?.preferred_currency;
  const currency: PreferredCurrency = stored === 'SEK' || stored === 'EUR' ? stored : defaultDisplayCurrency(defaultLanguage);
  const showVat: boolean = data?.show_vat ?? true;

  function formatPrice(
    priceCents: number, storedCurrency: string, lang: Language, basis: PriceBasis = profileBasis(taxProfile),
  ): string {
    // The tax profile decides rate, name and whether stored prices are incl. or excl. tax.
    // No tax (rate 0 / not registered) ⇒ the price is shown as it is, without a suffix.
    const applies = taxApplies(taxProfile);
    const effectiveCents = !applies
      ? priceCents
      : convertTaxBasis(priceCents, basis, showVat, taxProfile);

    // Suffix for excl. tax (e.g. "exkl. moms", "excl. VAT")
    const vatSuffix = showVat || !applies
      ? ''
      : `\u00a0${i18n.t('exclTax', { ns: 'common', lng: lang, tax: taxName(taxProfile, lang) })}`.replace(/ /g, '\u00a0');

    // EUR conversion (for display purposes)
    if (currency === 'EUR' && storedCurrency === 'SEK') {
      const eurCents = Math.round(effectiveCents / SEK_PER_EUR);
      return '\u2248\u00a0' + formatCurrency(eurCents, 'EUR', lang) + vatSuffix;
    }

    return formatCurrency(effectiveCents, storedCurrency, lang) + vatSuffix;
  }

  const isConverted = (storedCurrency: string) => currency === 'EUR' && storedCurrency === 'SEK';

  function formatAmount(amountCents: number, storedCurrency: string, lang: Language): string {
    if (isConverted(storedCurrency)) {
      return '\u2248\u00a0' + formatCurrency(Math.round(amountCents / SEK_PER_EUR), 'EUR', lang);
    }
    return formatCurrency(amountCents, storedCurrency, lang);
  }

  return {
    currency,
    showVat,
    formatPrice,
    formatAmount,
    isConverted,
    setCurrency: (c) => updatePrefs({ preferred_currency: c }),
    setShowVat: (v) => updatePrefs({ show_vat: v }),
    saving,
  };
}
