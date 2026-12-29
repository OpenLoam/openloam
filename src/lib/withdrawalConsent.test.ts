import { describe, expect, it } from 'vitest';
import { consentBlocksPurchase, consentBody, needsWithdrawalConsent } from './withdrawalConsent';

describe('withdrawal consent (browser side)', () => {
  it('is needed for private paid purchases only', () => {
    expect(needsWithdrawalConsent({ isCompany: false, isFree: false })).toBe(true);
    expect(needsWithdrawalConsent({ isCompany: true, isFree: false })).toBe(false);
    expect(needsWithdrawalConsent({ isCompany: false, isFree: true })).toBe(false);
  });

  it('blocks the buy button until the box is ticked', () => {
    expect(consentBlocksPurchase({ isCompany: false, isFree: false, accepted: false })).toBe(true);
    expect(consentBlocksPurchase({ isCompany: false, isFree: false, accepted: true })).toBe(false);
    expect(consentBlocksPurchase({ isCompany: true, isFree: false, accepted: false })).toBe(false);
  });

  it('sends consent only for private buyers', () => {
    expect(consentBody({ isCompany: false, language: 'en' })).toEqual({ withdrawalConsent: true, language: 'en' });
    expect(consentBody({ isCompany: true, language: 'sv' })).toEqual({ language: 'sv' });
  });
});
