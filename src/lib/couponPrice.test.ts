import { describe, expect, it } from 'vitest';
import { couponPriceBreakdown, couponDisplayFinalCents, serverLineAmountCents } from './couponPrice';
import { serviceChargeCents } from '../../supabase/functions/_shared/taxProfile';
import { courseChargeAmounts } from '../../supabase/functions/_shared/courseCharge';
import { DEFAULT_TAX_PROFILE, type TaxProfile } from '@/lib/taxProfile';

const incl: TaxProfile = { ...DEFAULT_TAX_PROFILE, registered: true, rate: 25, pricesIncludeTax: true };
const noTax: TaxProfile = { ...DEFAULT_TAX_PROFILE, registered: false };

describe('couponPriceBreakdown', () => {
  it('private, percent: the final price is the server\'s final_price_cents as is', () => {
    // 333.33 kr with 15% ⇒ 283.34 kr (validate_coupon rounds the discount down)
    const b = couponPriceBreakdown(33333, { discount_cents: 4999, final_price_cents: 28334 }, false, incl);
    expect(b).toMatchObject({ originalCents: 33333, finalCents: 28334, discountCents: 4999, chargedCents: 28334, taxCents: 0, isFree: false });
  });
  it('private, fixed amount', () => {
    const b = couponPriceBreakdown(50000, { discount_cents: 10000, final_price_cents: 40000 }, false, incl);
    expect(b.finalCents).toBe(40000);
    expect(b.chargedCents).toBe(40000);
  });
  it('company, percent: net after coupon + tax', () => {
    // net 26666 (333.33 incl. ⇒ 266.66 excl.), 15% ⇒ 22666; +25% ⇒ 28333
    const b = couponPriceBreakdown(26666, { discount_cents: 4000, final_price_cents: 22666 }, true, incl);
    expect(b.finalCents).toBe(22666);
    expect(b.taxCents).toBe(5667);
    expect(b.chargedCents).toBe(28333);
  });
  it('company, fixed amount', () => {
    const b = couponPriceBreakdown(40000, { discount_cents: 10000, final_price_cents: 30000 }, true, incl);
    expect(b.chargedCents).toBe(37500);
  });
  it('same amount the server charges (courseChargeAmounts)', () => {
    for (const [base, fin] of [[26666, 22666], [40000, 30000], [33333, 28334], [1, 0]] as const) {
      for (const company of [false, true]) {
        const b = couponPriceBreakdown(base, { discount_cents: base - fin, final_price_cents: fin }, company, incl);
        const server = courseChargeAmounts(base, fin, company, incl as never);
        expect(b.chargedCents).toBe(server.chargedCents);
      }
    }
  });
  it('no tax ⇒ no tax is added for companies', () => {
    const b = couponPriceBreakdown(40000, { discount_cents: 10000, final_price_cents: 30000 }, true, noTax);
    expect(b.chargedCents).toBe(30000);
    expect(b.taxCents).toBe(0);
  });
  it('free after coupon', () => {
    expect(couponPriceBreakdown(40000, { discount_cents: 40000, final_price_cents: 0 }, true, incl))
      .toMatchObject({ isFree: true, chargedCents: 0 });
  });
});

describe('coupon below Stripe\'s minimum', () => {
  const c = (fin: number) => ({ discount_cents: 10000 - fin, final_price_cents: fin });
  it.each([[299, true], [300, false], [301, false], [1, true]])('private SEK, %i öre ⇒ free: %s', (fin, free) => {
    const b = couponPriceBreakdown(10000, c(fin), false, incl, 'SEK');
    expect(b.roundedToFree).toBe(free);
    expect(b.isFree).toBe(free);
    expect(b.finalCents).toBe(free ? 0 : fin);
    expect(b.chargedCents).toBe(free ? 0 : fin);
  });
  it('company: the limit applies to the amount incl. tax that is charged', () => {
    // net 240 + 25% = 300 ⇒ at the limit, not free; net 239 ⇒ 299 ⇒ free
    expect(couponPriceBreakdown(10000, c(240), true, incl, 'SEK').roundedToFree).toBe(false);
    expect(couponPriceBreakdown(10000, c(239), true, incl, 'SEK').roundedToFree).toBe(true);
  });
  it('coupon that gives 0 is already free without rounding; without currency nothing changes', () => {
    const b = couponPriceBreakdown(10000, c(0), false, incl, 'SEK');
    expect(b.isFree).toBe(true);
    expect(b.roundedToFree).toBe(false);
    expect(couponPriceBreakdown(10000, c(100), false, incl).isFree).toBe(false);
  });
  it('couponDisplayFinalCents gives 0 below the limit', () => {
    expect(couponDisplayFinalCents(c(100), false, incl, 'SEK')).toBe(0);
    expect(couponDisplayFinalCents(c(500), false, incl, 'SEK')).toBe(500);
  });
});

describe('minimum in excl. tax mode', () => {
  const excl: TaxProfile = { ...DEFAULT_TAX_PROFILE, registered: true, rate: 25, pricesIncludeTax: false };
  const c = (fin: number) => ({ discount_cents: 10000 - fin, final_price_cents: fin });
  it('company, net 250 öre: the server sends 250 (<300) ⇒ free', () => {
    const b = couponPriceBreakdown(10000, c(250), true, excl, 'SEK');
    expect(b.roundedToFree).toBe(true);
    expect(b.finalCents).toBe(0);
  });
  it('company, net 300 öre: not free, and tax is shown as before', () => {
    const b = couponPriceBreakdown(10000, c(300), true, excl, 'SEK');
    expect(b.roundedToFree).toBe(false);
    expect(b.chargedCents).toBe(375);
  });
  it('incl. mode company: 240 net ⇒ 300 on the server, not free', () => {
    expect(couponPriceBreakdown(10000, c(240), true, incl, 'SEK').roundedToFree).toBe(false);
  });
  it('serverLineAmountCents follows the server\'s serviceChargeCents', () => {
    for (const p of [incl, excl, noTax]) for (const co of [false, true]) for (const n of [1, 239, 240, 250, 300]) {
      expect(serverLineAmountCents(n, co, p)).toBe(serviceChargeCents(n, co, p as never));
    }
  });
});
