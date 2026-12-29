import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { minimumChargeCents as edgeMinimum, checkMinimumCharge } from '../../supabase/functions/_shared/stripeMinimum';
import { MINIMUM_CHARGE_CENTS, minimumChargeCents, roundsToFreeWithCoupon } from './stripeMinimum';

describe('stripeMinimum (mirror of the edge file)', () => {
  const source = readFileSync('supabase/functions/_shared/stripeMinimum.ts', 'utf8');
  const edgeCodes = [...source.matchAll(/\b([a-z]{3}):\s*\d+/g)].map((m) => m[1]);

  it('has the same currencies and values as the edge file', () => {
    expect(edgeCodes.length).toBeGreaterThan(5);
    expect(Object.keys(MINIMUM_CHARGE_CENTS).sort()).toEqual([...edgeCodes].sort());
    for (const code of [...edgeCodes, 'xyz', 'SEK', 'Eur']) {
      expect(minimumChargeCents(code)).toBe(edgeMinimum(code));
    }
  });

  it.each([['sek', 299, true], ['sek', 300, false], ['sek', 301, false], ['sek', 1, true], ['sek', 0, false], ['usd', 49, true], ['usd', 50, false], ['xyz', 49, true], ['xyz', 50, false]])(
    '%s %i öre ⇒ rounded to free: %s (like the server with a coupon)',
    (currency, cents, expected) => {
      expect(roundsToFreeWithCoupon(cents, currency)).toBe(expected);
      expect(checkMinimumCharge(cents, currency, true) === 'round_to_free').toBe(expected);
    },
  );
});
