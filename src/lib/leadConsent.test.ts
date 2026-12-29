import { describe, expect, it } from 'vitest';
import { leadConsentStatus, type LeadConsentRow } from './leadConsent';

const base: LeadConsentRow = {
  subscribed_to_newsletter: false,
  newsletter_requested_at: null,
  newsletter_confirmed_at: null,
  consent_before_double_optin: false,
};

describe('leadConsentStatus', () => {
  it('no request ⇒ none', () => {
    expect(leadConsentStatus(base)).toBe('none');
  });
  it('ticked box without click ⇒ pending', () => {
    expect(leadConsentStatus({ ...base, newsletter_requested_at: '2026-12-18T10:00:00Z' })).toBe('pending');
  });
  it('clicked link ⇒ confirmed', () => {
    expect(leadConsentStatus({
      ...base, subscribed_to_newsletter: true,
      newsletter_requested_at: '2026-12-18T10:00:00Z', newsletter_confirmed_at: '2026-12-18T10:05:00Z',
    })).toBe('confirmed');
  });
  it('consent from before double opt-in ⇒ legacy', () => {
    expect(leadConsentStatus({ ...base, subscribed_to_newsletter: true, consent_before_double_optin: true })).toBe('legacy');
  });
  it('consent without confirmation and without marking (old code after the migration) ⇒ legacy, never confirmed', () => {
    expect(leadConsentStatus({ ...base, subscribed_to_newsletter: true })).toBe('legacy');
  });
  it('legacy that is later confirmed ⇒ confirmed', () => {
    expect(leadConsentStatus({
      ...base, subscribed_to_newsletter: true, consent_before_double_optin: true, newsletter_confirmed_at: '2026-12-18T10:05:00Z',
    })).toBe('confirmed');
  });
  it('unsubscribed after confirmation (false) ⇒ none, not pending', () => {
    expect(leadConsentStatus({
      ...base, newsletter_requested_at: '2026-12-18T10:00:00Z', newsletter_confirmed_at: '2026-12-18T10:05:00Z',
    })).toBe('none');
  });
});
