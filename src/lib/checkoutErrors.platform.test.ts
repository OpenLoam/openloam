import { describe, expect, it } from 'vitest';
import sv from '../../language-packs/sv/locales/admin.json';
import en from '@/i18n/locales/en/admin.json';
import svCommon from '../../language-packs/sv/locales/common.json';
import enCommon from '@/i18n/locales/en/common.json';
import { isPlatformCheckoutError, PLATFORM_CHECKOUT_ERRORS, refundErrorKey } from './checkoutErrors';

const get = (obj: unknown, path: string) => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

describe('platform errors in checkout and refund', () => {
  it('recognizes the platform\'s codes and nothing else', () => {
    for (const code of PLATFORM_CHECKOUT_ERRORS) expect(isPlatformCheckoutError({ error: code })).toBe(true);
    for (const body of [{ error: 'cohort_full' }, { error: 'integration_not_configured' }, {}, null, 'platform_unavailable']) {
      expect(isPlatformCheckoutError(body)).toBe(false);
    }
  });

  it('refund errors get a text in both languages; unknown codes ⇒ null', () => {
    for (const code of ['payment_account_not_connected', 'platform_unavailable', 'account_mismatch', 'stripe_error']) {
      const key = refundErrorKey(code)!;
      expect(typeof get(sv, key)).toBe('string');
      expect(typeof get(en, key)).toBe('string');
    }
    expect(refundErrorKey('Betalning hittades inte.')).toBeNull();
    expect(refundErrorKey(undefined)).toBeNull();
  });

  it('the buyer\'s text exists in both languages', () => {
    expect(typeof (svCommon as Record<string, unknown>).paymentsTemporarilyUnavailable).toBe('string');
    expect(typeof (enCommon as Record<string, unknown>).paymentsTemporarilyUnavailable).toBe('string');
  });
});
