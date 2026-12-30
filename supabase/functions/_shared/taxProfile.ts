// Tax profile per installation: admin_settings.tax_profile (`v: 1`).
// Corresponds to src/lib/taxProfile.ts in the frontend — keep the parser and calculations in sync.
// Default = today's Swedish behavior (25 %, prices incl. tax, registered). A missing/broken
// profile or read error ⇒ default, never a crashed purchase.
// Checkout turns on Stripe's automatic_tax (Stripe Tax) when tax applies. `inclusive` always gives the right
// total; `exclusive` requires Stripe Tax with registrations on the Stripe account (Stripe then computes itself,
// the profile's rate is only used in the display).

export type TaxProfile = {
  v: 1;
  country: string;
  /** `sv` and `en` are always there. */
  name: { sv: string; en: string } & Record<string, string>;
  rate: number;
  pricesIncludeTax: boolean;
  registered: boolean;
  /** Stripe Tax at checkout. Missing ⇒ on (as before). Keep in sync with src/lib/taxProfile.ts. */
  useStripeTax: boolean;
};

export const DEFAULT_TAX_PROFILE: TaxProfile = {
  v: 1,
  country: 'SE',
  name: { sv: 'moms', en: 'VAT' },
  rate: 25,
  pricesIncludeTax: true,
  registered: true,
  useStripeTax: true,
};

function cleanName(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const s = v.trim().slice(0, 40);
  return s || fallback;
}

/** Other languages only when they have a name. Kept also for one that is not installed, so that none is lost while a pack is away. */
function otherNames(n: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.keys(n)
    .filter((code) => /^[a-z]{2}(-[A-Z]{2})?$/.test(code) && code !== 'sv' && code !== 'en')
    .slice(0, 40)
    .map((code) => [code, cleanName(n[code], '')])
    .filter(([, name]) => name));
}

export function parseTaxProfile(raw: string | null | undefined): TaxProfile {
  if (!raw) return DEFAULT_TAX_PROFILE;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || p.v !== 1) return DEFAULT_TAX_PROFILE;
    const d = DEFAULT_TAX_PROFILE;
    const country = typeof p.country === 'string' && /^[A-Za-z]{2}$/.test(p.country.trim())
      ? p.country.trim().toUpperCase() : d.country;
    const n = p.name && typeof p.name === 'object' ? p.name : {};
    const rate = typeof p.rate === 'number' && Number.isFinite(p.rate) && p.rate >= 0 && p.rate <= 100
      ? Math.round(p.rate * 100) / 100 : d.rate;
    const pricesIncludeTax = typeof p.pricesIncludeTax === 'boolean' ? p.pricesIncludeTax : d.pricesIncludeTax;
    const registered = typeof p.registered === 'boolean' ? p.registered : d.registered;
    let useStripeTax = typeof p.useStripeTax === 'boolean' ? p.useStripeTax : d.useStripeTax;
    // Blocked combination (decision 2026-12-03): tax applies + Stripe Tax off + prices excl. tax
    // would show net price + tax but only charge the net. The UI refuses to save it; a profile that is
    // saved anyway is interpreted with Stripe Tax on (the safe default).
    if (registered && rate > 0 && !useStripeTax && !pricesIncludeTax) useStripeTax = true;
    return {
      v: 1,
      country,
      name: { ...otherNames(n), sv: cleanName(n.sv, d.name.sv), en: cleanName(n.en, d.name.en) },
      rate,
      pricesIncludeTax,
      registered,
      useStripeTax,
    };
  } catch {
    return DEFAULT_TAX_PROFILE;
  }
}

/** The tax's name in the language. One without a name of its own gets the English one. */
export function taxName(p: TaxProfile, lang: string): string {
  return p.name[lang] || p.name.en;
}

export function taxApplies(p: TaxProfile): boolean {
  return p.registered && p.rate > 0;
}

/** Value for Stripe's `tax_behavior`; `undefined` when no tax is added or Stripe Tax is off. */
export function stripeTaxBehavior(p: TaxProfile): 'inclusive' | 'exclusive' | undefined {
  if (!p.useStripeTax || !taxApplies(p)) return undefined;
  return p.pricesIncludeTax ? 'inclusive' : 'exclusive';
}

/**
 * Tax settings for a Stripe Checkout Session, in one place for all three
 * `create-*-checkout-session`. `automaticTax` is passed as `automatic_tax: { enabled }`,
 * `taxBehavior` is spread into `price_data` when it exists. Stripe Tax off ⇒ no tax at Stripe
 * and the price is charged as listed.
 */
export function stripeCheckoutTax(p: TaxProfile): {
  automaticTax: boolean;
  taxBehavior: 'inclusive' | 'exclusive' | undefined;
} {
  return { automaticTax: p.useStripeTax && taxApplies(p), taxBehavior: stripeTaxBehavior(p) };
}

/**
 * Amount to charge for a service. Prices incl. tax (default): companies state price excl.
 * tax, so the tax is added manually (as before ×1.25) while private persons pay the price
 * as listed. Prices excl. tax: Stripe adds the tax (`exclusive`), nothing manual.
 * No tax ⇒ the price unchanged.
 */
export function serviceChargeCents(priceCents: number, isCompany: boolean, p: TaxProfile): number {
  if (!taxApplies(p) || !p.pricesIncludeTax || !isCompany) return priceCents;
  return Math.round(priceCents * (1 + p.rate / 100));
}

/** Price exclusive of tax (minor units). No tax ⇒ unchanged. The same as in src/lib/taxProfile.ts. */
export function priceExclTax(cents: number, p: TaxProfile): number {
  if (!taxApplies(p) || !p.pricesIncludeTax) return cents;
  return Math.round(cents / (1 + p.rate / 100));
}

/**
 * The service's company price excl. tax (minor units). Own company price is already excl. tax; if missing,
 * the net is computed from the private price so the tax is not added twice.
 * The same as `companyNetPriceCents` in src/lib/taxProfile.ts.
 */
export function companyNetPriceCents(
  priceCents: number | null | undefined,
  companyPriceCents: number | null | undefined,
  p: TaxProfile,
): number | null {
  if (companyPriceCents != null && companyPriceCents > 0) return companyPriceCents;
  if (priceCents == null) return null;
  return priceExclTax(priceCents, p);
}

// Loose type as in payments.ts (avoids type-depth problems with the real client).
export type SettingsReader = { from: (table: string) => unknown };
type SettingsQuery = {
  select(cols: string): { eq(col: string, val: string): { maybeSingle(): PromiseLike<{
    data: { value?: string | null } | null; error: { message: string } | null;
  }> } };
};

/** Reads the profile with the service client. Read error ⇒ Swedish default. */
export async function getTaxProfile(supabase: SettingsReader): Promise<TaxProfile> {
  try {
    const { data, error } = await (supabase.from('admin_settings') as SettingsQuery)
      .select('value')
      .eq('key', 'tax_profile')
      .maybeSingle();
    if (error) {
      console.error('[tax] could not read admin_settings.tax_profile:', error.message);
      return DEFAULT_TAX_PROFILE;
    }
    return parseTaxProfile(data?.value ?? null);
  } catch (e) {
    console.error('[tax] unexpected error reading the tax profile:', e);
    return DEFAULT_TAX_PROFILE;
  }
}
