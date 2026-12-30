// Deno test: deno test --allow-env supabase/functions/_shared/taxProfile.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import {
  DEFAULT_TAX_PROFILE, companyNetPriceCents, getTaxProfile, parseTaxProfile, serviceChargeCents, stripeCheckoutTax, stripeTaxBehavior, taxName, type SettingsReader,
} from './taxProfile.ts';

Deno.test('missing, broken or unknown version ⇒ Swedish default', () => {
  for (const raw of [null, undefined, '', '{inte json', 'null', '42', JSON.stringify({ v: 2, rate: 0 })]) {
    assertEquals(parseTaxProfile(raw), DEFAULT_TAX_PROFILE, String(raw));
  }
});

Deno.test('valid profile is read, invalid fields get a default value', () => {
  const p = parseTaxProfile(JSON.stringify({
    v: 1, country: 'de', name: { sv: 'moms', en: 'sales tax' }, rate: 19, pricesIncludeTax: false, registered: true,
  }));
  assertEquals(p.country, 'DE');
  assertEquals(p.rate, 19);
  assertEquals(p.pricesIncludeTax, false);
  assertEquals(parseTaxProfile(JSON.stringify({ v: 1, rate: 'x', country: 'Sverige' })), DEFAULT_TAX_PROFILE);
  assertEquals(parseTaxProfile(JSON.stringify({ v: 1, rate: 250 })).rate, 25);
});

Deno.test('the default profile gives exactly the checkout of today', () => {
  assertEquals(stripeTaxBehavior(DEFAULT_TAX_PROFILE), 'inclusive');
  assertEquals(serviceChargeCents(10000, true, DEFAULT_TAX_PROFILE), 12500);
  assertEquals(serviceChargeCents(10000, false, DEFAULT_TAX_PROFILE), 10000);
  assertEquals(serviceChargeCents(9999, true, DEFAULT_TAX_PROFILE), Math.round(9999 * 1.25));
});

Deno.test('rate 0 or unregistered ⇒ no tax', () => {
  for (const p of [{ ...DEFAULT_TAX_PROFILE, rate: 0 }, { ...DEFAULT_TAX_PROFILE, registered: false }]) {
    assertEquals(stripeTaxBehavior(p), undefined);
    assertEquals(serviceChargeCents(10000, true, p), 10000);
  }
});

Deno.test('prices excl. tax ⇒ exclusive, no manual surcharge', () => {
  const p = { ...DEFAULT_TAX_PROFILE, pricesIncludeTax: false, rate: 13 };
  assertEquals(stripeTaxBehavior(p), 'exclusive');
  assertEquals(serviceChargeCents(10000, true, p), 10000);
});

Deno.test('a company without its own price is charged the net + tax once, not 156 %', () => {
  // Default: 12 500 incl. 25 % ⇒ net 10 000 ⇒ charged 12 500 (same as a private customer).
  const net = companyNetPriceCents(12500, null, DEFAULT_TAX_PROFILE)!;
  assertEquals(net, 10000);
  assertEquals(serviceChargeCents(net, true, DEFAULT_TAX_PROFILE), 12500);
  // The same total as if the company price had been set to the net.
  assertEquals(
    serviceChargeCents(net, true, DEFAULT_TAX_PROFILE),
    serviceChargeCents(companyNetPriceCents(12500, 10000, DEFAULT_TAX_PROFILE)!, true, DEFAULT_TAX_PROFILE),
  );
  // 0 counts as missing; the private customer's amount is unchanged.
  assertEquals(companyNetPriceCents(12500, 0, DEFAULT_TAX_PROFILE), 10000);
  assertEquals(serviceChargeCents(12500, false, DEFAULT_TAX_PROFILE), 12500);
  assertEquals(companyNetPriceCents(null, null, DEFAULT_TAX_PROFILE), null);
});

Deno.test('own company price is used as is (excl.)', () => {
  assertEquals(companyNetPriceCents(12500, 8000, DEFAULT_TAX_PROFILE), 8000);
  assertEquals(serviceChargeCents(8000, true, DEFAULT_TAX_PROFILE), 10000);
});

Deno.test('prices excl. tax or no tax ⇒ the private price is already net', () => {
  const excl = { ...DEFAULT_TAX_PROFILE, pricesIncludeTax: false };
  assertEquals(companyNetPriceCents(10000, null, excl), 10000);
  assertEquals(serviceChargeCents(10000, true, excl), 10000); // Stripe adds the tax
  for (const p of [{ ...DEFAULT_TAX_PROFILE, rate: 0 }, { ...DEFAULT_TAX_PROFILE, registered: false }]) {
    assertEquals(companyNetPriceCents(12500, null, p), 12500);
    assertEquals(serviceChargeCents(12500, true, p), 12500);
  }
});

function fake(result: { data: { value: string } | null; error: { message: string } | null }): SettingsReader {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve(result) };
  return { from: () => chain };
}

Deno.test('getTaxProfile: reads, and read error ⇒ default', async () => {
  const v = JSON.stringify({ v: 1, rate: 0 });
  assertEquals((await getTaxProfile(fake({ data: { value: v }, error: null }))).rate, 0);
  assertEquals(await getTaxProfile(fake({ data: null, error: null })), DEFAULT_TAX_PROFILE);
  const orig = console.error;
  console.error = () => {};
  try {
    assertEquals(await getTaxProfile(fake({ data: null, error: { message: 'boom' } })), DEFAULT_TAX_PROFILE);
  } finally {
    console.error = orig;
  }
});

Deno.test('useStripeTax missing/broken ⇒ on, only a boolean is accepted', () => {
  assertEquals(parseTaxProfile(JSON.stringify({ v: 1 })).useStripeTax, true);
  assertEquals(parseTaxProfile(JSON.stringify({ v: 1, useStripeTax: 'nej' })).useStripeTax, true);
  assertEquals(parseTaxProfile(JSON.stringify({ v: 1, useStripeTax: false })).useStripeTax, false);
  assertEquals(parseTaxProfile('{trasig').useStripeTax, true);
});

Deno.test('the default profile gives exactly the checkout of today (automatic_tax on, inclusive)', () => {
  assertEquals(stripeCheckoutTax(DEFAULT_TAX_PROFILE), { automaticTax: true, taxBehavior: 'inclusive' });
});

Deno.test('stripeCheckoutTax for all combinations', () => {
  for (const useStripeTax of [true, false]) {
    for (const pricesIncludeTax of [true, false]) {
      const cases = [
        { name: 'registrerad, 25 %', registered: true, rate: 25, applies: true },
        { name: 'sats 0', registered: true, rate: 0, applies: false },
        { name: 'ej registrerad', registered: false, rate: 25, applies: false },
      ];
      for (const c of cases) {
        const p = { ...DEFAULT_TAX_PROFILE, useStripeTax, pricesIncludeTax, registered: c.registered, rate: c.rate };
        const on = useStripeTax && c.applies;
        const expected = {
          automaticTax: on,
          taxBehavior: on ? (pricesIncludeTax ? 'inclusive' : 'exclusive') : undefined,
        };
        assertEquals(stripeCheckoutTax(p), expected, `${useStripeTax} ${pricesIncludeTax} ${c.name}`);
      }
    }
  }
});

Deno.test('Stripe Tax off does not touch the manual company surcharge (prices incl. tax)', () => {
  const off = { ...DEFAULT_TAX_PROFILE, useStripeTax: false };
  assertEquals(serviceChargeCents(10000, true, off), 12500);
  assertEquals(serviceChargeCents(10000, false, off), 10000);
  // Off + excl.: the price is charged as listed.
  assertEquals(serviceChargeCents(10000, true, { ...off, pricesIncludeTax: false }), 10000);
});

Deno.test('blocked combination: tax applies + Stripe Tax off + excl. tax ⇒ Stripe Tax on', () => {
  const parse = (o: Record<string, unknown>) => parseTaxProfile(JSON.stringify({ v: 1, ...o }));
  assertEquals(parse({ registered: true, rate: 25, pricesIncludeTax: false, useStripeTax: false }).useStripeTax, true);
  assertEquals(parse({ pricesIncludeTax: true, useStripeTax: false }).useStripeTax, false);
  assertEquals(parse({ registered: false, pricesIncludeTax: false, useStripeTax: false }).useStripeTax, false);
  assertEquals(parse({ rate: 0, pricesIncludeTax: false, useStripeTax: false }).useStripeTax, false);
});

Deno.test('the tax name in the language, else the English one', () => {
  const p = parseTaxProfile(JSON.stringify({ v: 1, name: { sv: 'moms', en: 'VAT', de: ' MwSt. ', fr: ' ' } }));
  assertEquals(p.name, { sv: 'moms', en: 'VAT', de: 'MwSt.' });
  assertEquals([taxName(p, 'de'), taxName(p, 'fr'), taxName(p, 'sv')], ['MwSt.', 'VAT', 'moms']);
});
