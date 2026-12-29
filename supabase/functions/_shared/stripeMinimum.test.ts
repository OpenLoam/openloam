// Deno test: deno test --allow-env supabase/functions/_shared/stripeMinimum.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import {
  amountTooSmall, checkMinimumCharge, DEFAULT_MINIMUM_CHARGE_CENTS, minimumChargeCents,
} from './stripeMinimum.ts';

Deno.test('limits for the currencies the app supports, regardless of case', () => {
  assertEquals(minimumChargeCents('sek'), 300);
  assertEquals(minimumChargeCents('SEK'), 300);
  assertEquals(minimumChargeCents('eur'), 50);
  assertEquals(minimumChargeCents('usd'), 50);
  assertEquals(minimumChargeCents('nok'), 300);
  assertEquals(minimumChargeCents('dkk'), 250);
  assertEquals(minimumChargeCents('gbp'), 30);
});

Deno.test('unknown currency ⇒ conservative default limit', () => {
  assertEquals(minimumChargeCents('xyz'), DEFAULT_MINIMUM_CHARGE_CENTS);
});

Deno.test('SEK with a coupon: just under, exactly at, over, 0', () => {
  assertEquals(checkMinimumCharge(299, 'sek', true), 'round_to_free');
  assertEquals(checkMinimumCharge(1, 'sek', true), 'round_to_free');
  assertEquals(checkMinimumCharge(300, 'sek', true), 'ok');
  assertEquals(checkMinimumCharge(301, 'sek', true), 'ok');
  assertEquals(checkMinimumCharge(0, 'sek', true), 'ok'); // 100 % coupon is handled by the free path
});

Deno.test('service 100 SEK with a fixed coupon 99 SEK (1 SEK left) ⇒ free', () => {
  assertEquals(checkMinimumCharge(10000 - 9900, 'sek', true), 'round_to_free');
});

Deno.test('without a coupon it is never rounded to free', () => {
  assertEquals(checkMinimumCharge(299, 'sek', false), 'too_small');
  assertEquals(checkMinimumCharge(300, 'sek', false), 'ok');
  assertEquals(checkMinimumCharge(0, 'sek', false), 'ok');
});

Deno.test('the limit follows the currency', () => {
  assertEquals(checkMinimumCharge(49, 'eur', true), 'round_to_free');
  assertEquals(checkMinimumCharge(50, 'eur', true), 'ok');
  assertEquals(checkMinimumCharge(299, 'eur', true), 'ok');
});

Deno.test('amountTooSmall gives 400 with amount_too_small', async () => {
  const res = amountTooSmall({ 'Access-Control-Allow-Origin': '*' });
  assertEquals(res.status, 400);
  assertEquals((await res.json()).error, 'amount_too_small');
});
