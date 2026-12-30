import { describe, it, expect } from 'vitest';
import {
  isBlockedTaxCombo,
  DEFAULT_TAX_PROFILE, companyNetPriceCents, convertTaxBasis, parseTaxProfile, serializeTaxProfile, priceExclTax, priceInclTax, taxApplies, taxName,
} from './taxProfile';

describe('parseTaxProfile', () => {
  it('missing, broken or unknown version ⇒ Swedish default', () => {
    for (const raw of [null, undefined, '', '{x', 'null', '5', JSON.stringify({ v: 2, rate: 0 })]) {
      expect(parseTaxProfile(raw)).toEqual(DEFAULT_TAX_PROFILE);
    }
  });
  it('reads valid fields and gives a default value for invalid ones', () => {
    const p = parseTaxProfile(JSON.stringify({ v: 1, country: 'de', name: { sv: ' moms ', en: '' }, rate: 19, pricesIncludeTax: false, registered: 'ja' }));
    expect(p).toEqual({ v: 1, country: 'DE', name: { sv: 'moms', en: 'VAT' }, rate: 19, pricesIncludeTax: false, registered: true, useStripeTax: true });
    expect(parseTaxProfile(JSON.stringify({ v: 1, rate: -1, country: 'Sverige' }))).toEqual(DEFAULT_TAX_PROFILE);
  });
  it('useStripeTax: missing or wrong type ⇒ on, false is respected', () => {
    expect(parseTaxProfile(JSON.stringify({ v: 1 })).useStripeTax).toBe(true);
    expect(parseTaxProfile(JSON.stringify({ v: 1, useStripeTax: 'nej' })).useStripeTax).toBe(true);
    expect(parseTaxProfile(JSON.stringify({ v: 1, useStripeTax: false })).useStripeTax).toBe(false);
    expect(parseTaxProfile('{trasig').useStripeTax).toBe(true);
    const off = { ...DEFAULT_TAX_PROFILE, useStripeTax: false };
    expect(parseTaxProfile(serializeTaxProfile(off))).toEqual(off);
  });
  it('round trip', () => {
    const p = { ...DEFAULT_TAX_PROFILE, rate: 13, registered: false };
    expect(parseTaxProfile(serializeTaxProfile(p))).toEqual(p);
  });
});

describe('blocked combination (Stripe Tax off + excl. tax)', () => {
  const parse = (o: object) => parseTaxProfile(JSON.stringify({ v: 1, ...o }));
  it('is interpreted as Stripe Tax on when tax applies', () => {
    const p = parse({ registered: true, rate: 25, pricesIncludeTax: false, useStripeTax: false });
    expect(p.useStripeTax).toBe(true);
    expect(isBlockedTaxCombo({ registered: true, rate: 25, pricesIncludeTax: false, useStripeTax: false })).toBe(true);
  });
  it('other combinations are not touched', () => {
    expect(parse({ pricesIncludeTax: true, useStripeTax: false }).useStripeTax).toBe(false);
    expect(parse({ registered: false, pricesIncludeTax: false, useStripeTax: false }).useStripeTax).toBe(false);
    expect(parse({ rate: 0, pricesIncludeTax: false, useStripeTax: false }).useStripeTax).toBe(false);
    expect(parse({ pricesIncludeTax: false, useStripeTax: true }).useStripeTax).toBe(true);
  });
});

describe('calculations', () => {
  it('default = today\'s 25% incl. VAT', () => {
    expect(priceExclTax(12500, DEFAULT_TAX_PROFILE)).toBe(10000);
    expect(priceInclTax(12500, DEFAULT_TAX_PROFILE)).toBe(12500);
  });
  it('prices excl. tax', () => {
    const p = { ...DEFAULT_TAX_PROFILE, pricesIncludeTax: false, rate: 20 };
    expect(priceInclTax(10000, p)).toBe(12000);
    expect(priceExclTax(10000, p)).toBe(10000);
  });
  it('rate 0 or unregistered ⇒ unchanged', () => {
    for (const p of [{ ...DEFAULT_TAX_PROFILE, rate: 0 }, { ...DEFAULT_TAX_PROFILE, registered: false }]) {
      expect(taxApplies(p)).toBe(false);
      expect(priceExclTax(12500, p)).toBe(12500);
      expect(priceInclTax(12500, p)).toBe(12500);
    }
  });
  it('the tax\'s name per language', () => {
    expect(taxName(DEFAULT_TAX_PROFILE, 'sv')).toBe('moms');
    expect(taxName(DEFAULT_TAX_PROFILE, 'en')).toBe('VAT');
  });
  it('a name in another language is kept and used, and one without a name gets the English one', () => {
    const p = parseTaxProfile(JSON.stringify({ v: 1, name: { sv: 'moms', en: 'VAT', de: ' MwSt. ', fr: ' ', es: 5, 'x y': 'no', __proto__: 'no' } }));
    expect(p.name).toEqual({ sv: 'moms', en: 'VAT', de: 'MwSt.' });
    expect(parseTaxProfile(serializeTaxProfile(p))).toEqual(p);
    expect([taxName(p, 'de'), taxName(p, 'fr'), taxName(p, 'sv')]).toEqual(['MwSt.', 'VAT', 'moms']);
  });
});

describe('company price', () => {
  it('an own price is used as is, a missing one is derived from the private price', () => {
    expect(companyNetPriceCents(12500, 8000, DEFAULT_TAX_PROFILE)).toBe(8000);
    expect(companyNetPriceCents(12500, null, DEFAULT_TAX_PROFILE)).toBe(10000);
    expect(companyNetPriceCents(12500, 0, DEFAULT_TAX_PROFILE)).toBe(10000);
    expect(companyNetPriceCents(null, null, DEFAULT_TAX_PROFILE)).toBeNull();
  });
  it('prices excl. or no tax ⇒ the private price is already net', () => {
    expect(companyNetPriceCents(10000, null, { ...DEFAULT_TAX_PROFILE, pricesIncludeTax: false })).toBe(10000);
    expect(companyNetPriceCents(12500, null, { ...DEFAULT_TAX_PROFILE, rate: 0 })).toBe(12500);
  });
  it('convertTaxBasis', () => {
    expect(convertTaxBasis(10000, 'excl', true, DEFAULT_TAX_PROFILE)).toBe(12500);
    expect(convertTaxBasis(12500, 'incl', false, DEFAULT_TAX_PROFILE)).toBe(10000);
    expect(convertTaxBasis(10000, 'excl', false, DEFAULT_TAX_PROFILE)).toBe(10000);
    expect(convertTaxBasis(10000, 'excl', true, { ...DEFAULT_TAX_PROFILE, registered: false })).toBe(10000);
  });
});
