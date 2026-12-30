/**
 * Tax profile per installation. Stored as JSON in `admin_settings.tax_profile`
 * (`v: 1`; the table is publicly readable, nothing sensitive here). Replaces the hard-coded Swedish
 * VAT. Default = today's behaviour: Sweden, VAT 25 %, prices incl. tax, registered.
 *
 * No tax engine of its own and no reverse charge. Checkout uses Stripe Tax
 * (`automatic_tax`): "incl. tax" always gives the right total, "excl. tax" requires Stripe Tax with
 * registrations on the Stripe account and the rate here is then used only for display. Keep in sync with
 * supabase/functions/_shared/taxProfile.ts (same parser and calculations).
 */
export const TAX_PROFILE_KEY = 'tax_profile';

export type TaxProfile = {
  v: 1;
  /** The seller's country (ISO 3166-1 alpha-2, uppercase). */
  country: string;
  /** The tax's name per language, e.g. moms / VAT / IVA / sales tax. `sv` and `en` are always there. */
  name: { sv: string; en: string } & Record<string, string>;
  /** Standard rate in percent (0–100). */
  rate: number;
  /** Are prices stated including tax (true) or excluding (false)? */
  pricesIncludeTax: boolean;
  /** Is the seller tax-registered? Off ⇒ no tax is added. */
  registered: boolean;
  /**
   * Let Stripe Tax calculate the tax at checkout (`automatic_tax`). On (default) = as before.
   * Off ⇒ no `automatic_tax`/`tax_behavior`; the price is charged as it reads and the rate is used
   * only in display and receipt.
   */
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

const MAX_NAME = 40;

function cleanName(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const s = v.trim().slice(0, MAX_NAME);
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

/** Crash-safe: missing, broken or unknown version ⇒ Swedish default; invalid fields ⇒ default value. */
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
    // would show net price + tax but only charge the net. The UI refuses to save it; a profile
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

/** The blocked combination: tax applies, Stripe Tax off and prices excl. tax. */
export function isBlockedTaxCombo(p: Pick<TaxProfile, 'registered' | 'rate' | 'useStripeTax' | 'pricesIncludeTax'>): boolean {
  return p.registered && p.rate > 0 && !p.useStripeTax && !p.pricesIncludeTax;
}

export function serializeTaxProfile(p: TaxProfile): string {
  return JSON.stringify(parseTaxProfile(JSON.stringify(p)));
}

/** Is tax added at all? Off if the seller is not registered or the rate is 0. */
export function taxApplies(p: TaxProfile): boolean {
  return p.registered && p.rate > 0;
}

/** The tax's name in the language. One without a name of its own gets the English one. */
export function taxName(p: TaxProfile, lang: string): string {
  return p.name[lang] || p.name.en;
}

/** Price including tax (öre). No tax ⇒ unchanged. */
export function priceInclTax(cents: number, p: TaxProfile): number {
  if (!taxApplies(p) || p.pricesIncludeTax) return cents;
  return Math.round(cents * (1 + p.rate / 100));
}

/** Price excluding tax (öre). No tax ⇒ unchanged. */
export function priceExclTax(cents: number, p: TaxProfile): number {
  if (!taxApplies(p) || !p.pricesIncludeTax) return cents;
  return Math.round(cents / (1 + p.rate / 100));
}

/** States whether a stored amount is already including or excluding tax. */
export type PriceBasis = 'incl' | 'excl';

/** The basis for prices that follow the profile (private prices): incl. or excl. depending on `pricesIncludeTax`. */
export function profileBasis(p: TaxProfile): PriceBasis {
  return p.pricesIncludeTax ? 'incl' : 'excl';
}

/** Converts an amount from its basis to incl. (`wantIncl`) or excl. tax. No tax ⇒ unchanged. */
export function convertTaxBasis(cents: number, basis: PriceBasis, wantIncl: boolean, p: TaxProfile): number {
  if (!taxApplies(p) || (basis === 'incl') === wantIncl) return cents;
  return wantIncl ? Math.round(cents * (1 + p.rate / 100)) : Math.round(cents / (1 + p.rate / 100));
}

/**
 * The service's company price excl. tax (öre). A company price of its own is already excl. tax and is used
 * as is; if it is missing the net is calculated from the private price, so that the company is not
 * charged tax twice. The private price follows the profile (incl. or excl.).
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
