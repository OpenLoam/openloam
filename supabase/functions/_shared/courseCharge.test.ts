// Deno test: deno test --allow-env supabase/functions/_shared/courseCharge.test.ts
import { assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { buildCourseSessionParams, courseChargeAmounts } from './courseCharge.ts';
import { DEFAULT_TAX_PROFILE } from './taxProfile.ts';
import { courseBasePriceCents } from './coursePricing.ts';

const base = {
  itemName: 'Kurs', currency: 'sek', userId: 'u-1', userEmail: 'a@example.test',
  courseId: 'c-1', cohortId: 'h-1', purchaseType: 'course' as const, courseSlug: 'kurs',
  siteUrl: 'https://example.test', taxProfile: DEFAULT_TAX_PROFILE,
};

Deno.test('333.33 SEK with 15 %: Stripe gets the platform final price 28334 (not 28333)', () => {
  const s = buildCourseSessionParams({ ...base, basePriceCents: 33333, finalPriceCents: 28334, couponCode: 'TEST15PCT' });
  assertEquals(s.line_items[0].price_data.unit_amount, 28334);
  assertFalse('discounts' in s);
  assertFalse('allow_promotion_codes' in s);
  assertEquals(s.metadata.coupon_code, 'TEST15PCT');
  const d = s.line_items[0].price_data.product_data.description ?? '';
  assertEquals(d.includes('TEST15PCT'), true);
});

Deno.test('fixed amount: the line amount is base minus discount', () => {
  const s = buildCourseSessionParams({ ...base, basePriceCents: 99000, finalPriceCents: 89000, couponCode: 'MINUS100' });
  assertEquals(s.line_items[0].price_data.unit_amount, 89000);
});

Deno.test('without a coupon: list price, no description, no coupon_code', () => {
  const s = buildCourseSessionParams({ ...base, basePriceCents: 99000, finalPriceCents: 99000, couponCode: null });
  assertEquals(s.line_items[0].price_data.unit_amount, 99000);
  assertEquals('description' in s.line_items[0].price_data.product_data, false);
  assertEquals('coupon_code' in s.metadata, false);
});

Deno.test('tax: incl. gives tax_behavior inclusive, excl. exclusive, not registered no tax', () => {
  const incl = buildCourseSessionParams({ ...base, basePriceCents: 10000, finalPriceCents: 10000, couponCode: null });
  assertEquals(incl.automatic_tax.enabled, true);
  assertEquals(incl.line_items[0].price_data.tax_behavior, 'inclusive');
  const excl = buildCourseSessionParams({
    ...base, basePriceCents: 10000, finalPriceCents: 8000, couponCode: 'X',
    taxProfile: { ...DEFAULT_TAX_PROFILE, pricesIncludeTax: false },
  });
  assertEquals(excl.line_items[0].price_data.unit_amount, 8000);
  assertEquals(excl.line_items[0].price_data.tax_behavior, 'exclusive');
  const none = buildCourseSessionParams({
    ...base, basePriceCents: 10000, finalPriceCents: 10000, couponCode: null,
    taxProfile: { ...DEFAULT_TAX_PROFILE, registered: false },
  });
  assertEquals(none.automatic_tax.enabled, false);
  assertEquals('tax_behavior' in none.line_items[0].price_data, false);
});

// ── Company price on card purchase ──────────────────────────────────────────
const course = { price_cents: 33333, price_company_cents: null, coaching_price_cents: 62500 };
const EXCL = { ...DEFAULT_TAX_PROFILE, pricesIncludeTax: false };

Deno.test('base price: private as listed, company net from the private price or its own company price', () => {
  assertEquals(courseBasePriceCents(course, 'course', false, DEFAULT_TAX_PROFILE), 33333);
  assertEquals(courseBasePriceCents(course, 'course', true, DEFAULT_TAX_PROFILE), 26666);
  assertEquals(courseBasePriceCents({ ...course, price_company_cents: 30000 }, 'course', true, DEFAULT_TAX_PROFILE), 30000);
  assertEquals(courseBasePriceCents(course, 'bundle', true, DEFAULT_TAX_PROFILE), 50000);
  assertEquals(courseBasePriceCents({ ...course, price_cents: 0 }, 'course', false, DEFAULT_TAX_PROFILE), null);
});

Deno.test('company without a coupon: net 30000 + 25 % ⇒ Stripe is charged 37500, metadata company', () => {
  const s = buildCourseSessionParams({ ...base, isCompany: true, basePriceCents: 30000, finalPriceCents: 30000, couponCode: null });
  assertEquals(s.line_items[0].price_data.unit_amount, 37500);
  assertEquals(s.metadata.customer_type, 'company');
  assertEquals('discounts' in s, false);
  const c = courseChargeAmounts(30000, 30000, true, DEFAULT_TAX_PROFILE);
  assertEquals(c, { originalCents: 37500, chargedCents: 37500, discountCents: 0 });
});

Deno.test('company with a coupon: the final price (net) gets VAT, the amounts in payments on the same basis', () => {
  // 26666 net, 15 % ⇒ validate_coupon gives 22666 (rounds down)
  const s = buildCourseSessionParams({ ...base, isCompany: true, basePriceCents: 26666, finalPriceCents: 22666, couponCode: 'TEST15PCT' });
  assertEquals(s.line_items[0].price_data.unit_amount, 28333); // 22666 × 1,25 = 28332,5
  assertEquals(s.metadata.coupon_code, 'TEST15PCT');
  const c = courseChargeAmounts(26666, 22666, true, DEFAULT_TAX_PROFILE);
  assertEquals(c.chargedCents, s.line_items[0].price_data.unit_amount);
  assertEquals(c.originalCents, 33333);
  assertEquals(c.discountCents, c.originalCents - c.chargedCents);
});

Deno.test('private is unchanged: no added VAT, customer_type private', () => {
  const s = buildCourseSessionParams({ ...base, basePriceCents: 33333, finalPriceCents: 28334, couponCode: 'X' });
  assertEquals(s.line_items[0].price_data.unit_amount, 28334);
  assertEquals(s.metadata.customer_type, 'private');
  assertEquals(courseChargeAmounts(33333, 28334, false, DEFAULT_TAX_PROFILE).discountCents, 4999);
});

Deno.test('prices excl. tax: company and private are charged the net, Stripe adds the tax', () => {
  const s = buildCourseSessionParams({ ...base, isCompany: true, taxProfile: EXCL, basePriceCents: 30000, finalPriceCents: 24000, couponCode: 'X' });
  assertEquals(s.line_items[0].price_data.unit_amount, 24000);
  assertEquals(s.line_items[0].price_data.tax_behavior, 'exclusive');
  assertEquals(courseBasePriceCents(course, 'course', true, EXCL), 33333);
});

Deno.test('no tax: company is charged the price as listed', () => {
  const none = { ...DEFAULT_TAX_PROFILE, registered: false };
  const s = buildCourseSessionParams({ ...base, isCompany: true, taxProfile: none, basePriceCents: 10000, finalPriceCents: 10000, couponCode: null });
  assertEquals(s.line_items[0].price_data.unit_amount, 10000);
});

Deno.test('return addresses and Stripe language follow the buyer', () => {
  const s = buildCourseSessionParams({ ...base, basePriceCents: 1000, finalPriceCents: 1000, couponCode: null, lang: 'en' });
  assertEquals(s.success_url, 'https://example.test/app/course/kurs?payment=success');
  assertEquals(s.cancel_url, 'https://example.test/en/courses/kurs?payment=cancelled');
  assertEquals(s.locale, 'en');
});
