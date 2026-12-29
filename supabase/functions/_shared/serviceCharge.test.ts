// Deno test: deno test --allow-env supabase/functions/_shared/serviceCharge.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { buildServiceSessionParams, freeServiceAdminEmailHtml, servicePendingPaymentFields, serviceCouponDescription, serviceLineAmountCents } from './serviceCharge.ts';
import { DEFAULT_TAX_PROFILE } from './taxProfile.ts';

const P = DEFAULT_TAX_PROFILE;

// The platform's calculation (validate_coupon): integer division ⇒ rounds the discount down.
const platformFinal = (base: number, percent: number) => base - Math.floor((base * percent) / 100);
// What Stripe would compute with a percentage coupon: rounds the discount to nearest.
const stripePercentTotal = (line: number, percent: number) => Math.round(line * (1 - percent / 100));

Deno.test('private: the line amount is the final price, no double discount (percentage and fixed amount)', () => {
  assertEquals(serviceLineAmountCents(80000, false, P), 80000);
  assertEquals(serviceLineAmountCents(90000, false, P), 90000);
});

Deno.test('333 SEK with 15 %, private: Stripe charges exactly the displayed amount', () => {
  const shown = platformFinal(33300, 15); // 28305
  assertEquals(serviceLineAmountCents(shown, false, P), shown);
});

Deno.test('333.33 SEK with 15 % (the rounding used to differ): private is charged exactly the displayed amount', () => {
  const base = 33333;
  const shown = platformFinal(base, 15); // 28334 (discount 4999)
  assertEquals(shown, 28334);
  // The old path (list price + Stripe percentage) gave 28333 – 1 öre wrong.
  assertEquals(stripePercentTotal(base, 15), 28333);
  assertEquals(serviceLineAmountCents(shown, false, P), shown);
});

Deno.test('333.33 SEK with 15 %, company: charged exactly the displayed final price + added VAT', () => {
  const shown = platformFinal(33333, 15); // the net shown (excl. VAT)
  assertEquals(serviceLineAmountCents(shown, true, P), Math.round(shown * 1.25));
});

Deno.test('333 SEK with 15 %, company: final price + VAT', () => {
  const shown = platformFinal(33300, 15);
  assertEquals(serviceLineAmountCents(shown, true, P), Math.round(28305 * 1.25));
});

Deno.test('fixed amount, company: (base - discount) + VAT', () => {
  assertEquals(serviceLineAmountCents(90000, true, P), 112500);
});

Deno.test('prices excl. tax or tax off: no added VAT', () => {
  assertEquals(serviceLineAmountCents(90000, true, { ...P, pricesIncludeTax: false }), 90000);
  assertEquals(serviceLineAmountCents(90000, true, { ...P, registered: false }), 90000);
});

// ── Session parameters: the discount is only applied once ─────────────────────

const base = {
  serviceId: 'svc-1', serviceTitle: 'Coaching', serviceSlug: 'coaching', currency: 'sek',
  userId: 'u-1', userEmail: 'a@example.test', siteUrl: 'https://example.test', taxProfile: P,
};

Deno.test('session with a coupon: no discounts/promotion codes, the line amount is the final price', () => {
  const s = buildServiceSessionParams({
    ...base, isCompany: false, basePriceCents: 33333, finalPriceCents: 28334, couponCode: 'TEST15PCT',
  }) as Record<string, unknown>;
  assertEquals('discounts' in s, false);
  assertEquals('allow_promotion_codes' in s, false);
  const li = (s.line_items as { price_data: { unit_amount: number; tax_behavior?: string } }[])[0];
  assertEquals(li.price_data.unit_amount, 28334);
  assertEquals(li.price_data.tax_behavior, 'inclusive');
  assertEquals((s.metadata as Record<string, string>).coupon_code, 'TEST15PCT');
});

Deno.test('session for a company with a fixed coupon: (base − discount) + VAT, customer type in metadata', () => {
  const s = buildServiceSessionParams({
    ...base, isCompany: true, basePriceCents: 80000, finalPriceCents: 70000, couponCode: 'TEST100KR',
  });
  assertEquals(s.line_items[0].price_data.unit_amount, 87500);
  assertEquals(s.metadata.customer_type, 'company');
  assertEquals('discounts' in s, false);
});

Deno.test('session without a coupon: no discount text and no coupon_code', () => {
  const s = buildServiceSessionParams({
    ...base, isCompany: false, basePriceCents: 100000, finalPriceCents: 100000, couponCode: null,
  });
  assertEquals(s.line_items[0].price_data.product_data, { name: 'Coaching' });
  assertEquals('coupon_code' in s.metadata, false);
});

Deno.test('receipt text: code, discount and list price on the line amount basis', () => {
  const norm = (t: string) => t.replace(/\s/g, ' ');
  // Private: 1 000 SEK − 10 % ⇒ −100 SEK.
  assertEquals(
    norm(serviceCouponDescription('TEST10PCT', 100000, 90000, false, 'sek', P)),
    'Rabattkod TEST10PCT: −100,00 kr (ordinarie 1 000,00 kr)',
  );
  // Company: 800 SEK excl. ⇒ 1 000 SEK incl., 700 SEK excl. ⇒ 875 SEK incl. ⇒ −125 SEK.
  assertEquals(
    norm(serviceCouponDescription('TEST100KR', 80000, 70000, true, 'sek', P)),
    'Rabattkod TEST100KR: −125,00 kr (ordinarie 1 000,00 kr)',
  );
  const s = buildServiceSessionParams({
    ...base, isCompany: true, basePriceCents: 80000, finalPriceCents: 70000, couponCode: 'TEST100KR',
  });
  assertEquals(norm(s.line_items[0].price_data.product_data.description ?? ''), 'Rabattkod TEST100KR: −125,00 kr (ordinarie 1 000,00 kr)');
});

Deno.test('Stripe Tax off: no automatic_tax and no tax_behavior, the amount unchanged', () => {
  const s = buildServiceSessionParams({
    ...base, taxProfile: { ...P, useStripeTax: false },
    isCompany: true, basePriceCents: 80000, finalPriceCents: 70000, couponCode: 'TEST100KR',
  });
  assertEquals(s.automatic_tax.enabled, false);
  assertEquals('tax_behavior' in s.line_items[0].price_data, false);
  assertEquals(s.line_items[0].price_data.unit_amount, 87500);
});

Deno.test('pending payments row, company 800 SEK with 10 %: charged amount incl. VAT', () => {
  const f = servicePendingPaymentFields({ finalPriceCents: 72000, basePriceCents: 80000, discountCents: 8000, couponCode: 'RABATT10', isCompany: true, taxProfile: P });
  assertEquals(f.amount_cents, 90000);
  assertEquals(f.customer_type, 'company');
  assertEquals(f.discount_cents, 10000);
  assertEquals(f.original_amount_cents, 100000);
  assertEquals(f.original_amount_cents! - f.discount_cents, f.amount_cents);
});

Deno.test('pending payments row, company incl. tax with a coupon: 90 000 / 100 000 / 10 000', () => {
  const f = servicePendingPaymentFields({ finalPriceCents: 72000, basePriceCents: 80000, discountCents: 8000, couponCode: 'K', isCompany: true, taxProfile: P });
  assertEquals([f.amount_cents, f.original_amount_cents, f.discount_cents], [90000, 100000, 10000]);
});

Deno.test('pending payments row, company with an odd amount: original − discount = charged exactly', () => {
  for (const [base, final] of [[33333, 28334], [39215, 33333], [12345, 6173], [99999, 1]]) {
    const f = servicePendingPaymentFields({ finalPriceCents: final, basePriceCents: base, discountCents: base - final, couponCode: 'K', isCompany: true, taxProfile: P });
    assertEquals(f.amount_cents, Math.round(final * 1.25));
    assertEquals(f.original_amount_cents, Math.round(base * 1.25));
    assertEquals(f.original_amount_cents! - f.discount_cents, f.amount_cents);
  }
});

Deno.test('pending payments row, excl. tax: unchanged (the webhook recomputes) ', () => {
  const ex = { ...P, pricesIncludeTax: false };
  const f = servicePendingPaymentFields({ finalPriceCents: 72000, basePriceCents: 80000, discountCents: 8000, couponCode: 'K', isCompany: true, taxProfile: ex });
  assertEquals([f.amount_cents, f.original_amount_cents, f.discount_cents], [72000, 80000, 8000]);
});

Deno.test('pending payments row, no tax: unchanged', () => {
  for (const tp of [{ ...P, rate: 0 }, { ...P, registered: false }]) {
    const f = servicePendingPaymentFields({ finalPriceCents: 72000, basePriceCents: 80000, discountCents: 8000, couponCode: 'K', isCompany: true, taxProfile: tp });
    assertEquals([f.amount_cents, f.original_amount_cents, f.discount_cents], [72000, 80000, 8000]);
  }
});

Deno.test('pending payments row, private: unchanged amount and customer type private', () => {
  const f = servicePendingPaymentFields({ finalPriceCents: 72000, basePriceCents: 80000, discountCents: 8000, couponCode: 'RABATT10', isCompany: false, taxProfile: P });
  assertEquals(f.amount_cents, 72000);
  assertEquals(f.customer_type, 'private');
  assertEquals(f.discount_cents, 8000);
  assertEquals(f.original_amount_cents, 80000);
});

Deno.test('pending payments row without a coupon: no original amount', () => {
  const f = servicePendingPaymentFields({ finalPriceCents: 80000, basePriceCents: 80000, discountCents: 0, couponCode: null, isCompany: true, taxProfile: P });
  assertEquals(f.amount_cents, 100000);
  assertEquals(f.original_amount_cents, null);
});

Deno.test('pending payments row matches the Stripe line amount', () => {
  for (const isCompany of [true, false]) {
    const f = servicePendingPaymentFields({ finalPriceCents: 33333, basePriceCents: 39215, discountCents: 5882, couponCode: 'X', isCompany, taxProfile: P });
    assertEquals(f.amount_cents, serviceLineAmountCents(33333, isCompany, P));
  }
});

Deno.test('admin mail on a free purchase escapes title, email and coupon code', () => {
  const html = freeServiceAdminEmailHtml('Coachning <script>alert(1)</script> & mer', 'a"<b>@x.se', '0 SEK (100% kupong)', '<i>KOD</i>');
  assertEquals(html.includes('<script>'), false);
  assertEquals(html.includes('<b>'), false);
  assertEquals(html.includes('<i>'), false);
  assertEquals(html.includes('Coachning &lt;script&gt;alert(1)&lt;/script&gt; &amp; mer'), true);
});

Deno.test('return addresses and Stripe language follow the buyer, Swedish when omitted', () => {
  const sv = buildServiceSessionParams({ ...base, isCompany: false, basePriceCents: 1000, finalPriceCents: 1000, couponCode: null });
  assertEquals(sv.success_url, 'https://example.test/sv/services/coaching?payment=success');
  assertEquals(sv.locale, 'sv');
  const en = buildServiceSessionParams({ ...base, isCompany: false, basePriceCents: 1000, finalPriceCents: 1000, couponCode: null, lang: 'en' });
  assertEquals(en.success_url, 'https://example.test/en/services/coaching?payment=success');
  assertEquals(en.cancel_url, 'https://example.test/en/services/coaching?payment=cancelled');
  assertEquals(en.locale, 'en');
});
