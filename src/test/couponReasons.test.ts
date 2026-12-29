import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COUPON_REASONS } from '../../supabase/functions/_shared/couponReason';
import { couponRefusalText, FUNCTION_ERROR_KEYS } from '@/lib/functionError';

// Every reason validate_coupon refuses a coupon for has a code, and every code a text.
const ROOT = resolve(__dirname, '../..');
const MIGRATIONS = join(ROOT, 'supabase/migrations');
/** The body of the latest definition of validate_coupon. */
const sql = readdirSync(MIGRATIONS).sort()
  .map((f) => /CREATE (?:OR REPLACE )?FUNCTION "?public"?\."?validate_coupon"?\([\s\S]*?\$\$;/.exec(readFileSync(join(MIGRATIONS, f), 'utf8'))?.[0])
  .filter(Boolean).at(-1)!;

const texts = (dir: string) => JSON.parse(readFileSync(join(ROOT, dir, 'common.json'), 'utf8')).functionErrors as Record<string, string>;
const en = texts('src/i18n/locales/en');
const sv = texts('language-packs/sv/locales');
const translate = (from: Record<string, string>) => (key: string, options?: { amount: string }) =>
  from[key.replace('common:functionErrors.', '')].replace('{{amount}}', options?.amount ?? '{{amount}}');
const kr = (cents: number) => `SEK ${cents / 100}`;

describe('validate_coupon', () => {
  it('answers with exactly the known codes', () => {
    const codes = [...sql.matchAll(/'(coupon_[a-z_]+)'/g)].map((m) => m[1]);
    expect([...new Set(codes)].sort()).toEqual([...COUPON_REASONS].sort());
  });

  it('gives a code with every refusal', () => {
    const refusals = [...sql.matchAll(/RETURN QUERY SELECT false,[\s\S]*?;/g)].map((m) => m[0]);
    expect(refusals.length).toBeGreaterThan(5);
    for (const refusal of refusals) {
      const reasons = refusal.match(/'(?:Ogiltig|Kupongkoden)[^']*'/g) ?? [];
      expect(reasons.length, refusal).toBeGreaterThan(0);
      expect(refusal.match(/'coupon_[a-z_]+'/g), refusal).toHaveLength(reasons.length);
    }
  });
});

describe('the reason on the course and service pages', () => {
  it.each(COUPON_REASONS)('%s has an English and a Swedish text', (code) => {
    expect(FUNCTION_ERROR_KEYS[code]).toBe(`common:functionErrors.${code}`);
    const refusal = { error_message: 'From the database.', error_code: code, min_amount_cents: null };
    expect(couponRefusalText(translate(en), refusal, kr)).toBe(en[code]);
    expect(couponRefusalText(translate(sv), refusal, kr)).toBe(sv[code]);
    expect(en[code]).toBeTruthy();
    expect(sv[code]).toBeTruthy();
    expect(sv[code]).not.toBe(en[code]);
  });

  it('says the minimum amount when the database gives it', () => {
    const refusal = { error_message: 'x', error_code: 'coupon_min_amount', min_amount_cents: 30050 };
    expect(couponRefusalText(translate(en), refusal, kr)).toContain('at least SEK 300.5');
    expect(couponRefusalText(translate(sv), refusal, kr)).toContain('minst SEK 300.5');
  });

  it('shows the database text before the migration has run, and for a code newer than the page', () => {
    expect(couponRefusalText(translate(en), { error_message: 'Ogiltig kupongkod.' }, kr)).toBe('Ogiltig kupongkod.');
    expect(couponRefusalText(translate(en), { error_message: 'Något nytt.', error_code: 'coupon_new' }, kr)).toBe('Något nytt.');
    expect(couponRefusalText(translate(en), { error_message: null }, kr)).toBe(en.coupon_invalid);
  });
});
