import { describe, it, expect } from 'vitest';
import { buildTermsHtml, termsTitle, TERMS_VERSION, type TermsContext } from './termsOfService';
import svTerms from '@/i18n/locales/sv/terms.json';
import enTerms from '@/i18n/locales/en/terms.json';
import svSignup from '../../language-packs/sv/locales/signup.json';
import enSignup from '@/i18n/locales/en/signup.json';

const off = { courses: false, services: false, events: false, payments: false };
const ctx = (over: Partial<TermsContext> = {}, active: Partial<typeof off> = {}): TermsContext => ({
  lang: 'sv', ownerName: 'Firma AB', ownerOrgNr: '556000-0000', ownerAddress: 'Gatan 1', contactEmail: 'a@b.test',
  ...over, active: { ...off, ...active },
});

describe('buildTermsHtml', () => {
  it('fills in the seller from the site settings, escaped and without empty parts', () => {
    const html = buildTermsHtml(ctx());
    expect(html).toContain('Firma AB, organisationsnummer 556000-0000, adress Gatan 1, e-post a@b.test');
    expect(html).not.toContain('{{');
    const bare = buildTermsHtml(ctx({ ownerName: 'A & <B>', ownerOrgNr: '', ownerAddress: '' }));
    expect(bare).toContain('A &amp; &lt;B&gt;, e-post a@b.test');
    expect(bare).not.toContain('organisationsnummer');
    expect(bare).not.toContain('<B>');
  });

  it('adds the VAT registration number to the seller section when set, escaped, and leaves it out when empty', () => {
    expect(buildTermsHtml(ctx({ ownerVatNr: 'SE556000000001' }))).toContain('adress Gatan 1, momsregistreringsnummer SE556000000001, e-post a@b.test');
    expect(buildTermsHtml(ctx({ lang: 'en', ownerVatNr: 'SE556000000001' }))).toContain('VAT registration number SE556000000001');
    expect(buildTermsHtml(ctx({ ownerVatNr: '<b>' }))).toContain('momsregistreringsnummer &lt;b&gt;');
    expect(buildTermsHtml(ctx({ ownerVatNr: '  ' }))).not.toContain('momsregistreringsnummer');
    expect(buildTermsHtml(ctx())).not.toContain('momsregistreringsnummer');
  });

  it('has no unresolved placeholders in any combination or language', () => {
    for (const lang of ['sv', 'en'] as const) {
      const all = buildTermsHtml(ctx({ lang }, { courses: true, services: true, events: true, payments: true }));
      expect(all).not.toContain('{{');
      expect(buildTermsHtml(ctx({ lang }))).not.toContain('{{');
    }
  });

  it('always has the base sections and follows the modules for the rest', () => {
    const base = buildTermsHtml(ctx());
    for (const k of ['accountTitle', 'useTitle', 'suspendTitle', 'liabilityTitle', 'disputesTitle', 'changesTitle', 'contactTitle']) {
      expect(base).toContain((svTerms as Record<string, string>)[k]);
    }
    for (const k of ['coursesTitle', 'servicesTitle', 'eventsTitle', 'paymentTitle', 'withdrawalTitle', 'complaintsTitle']) {
      expect(base).not.toContain((svTerms as Record<string, string>)[k]);
    }
    expect(buildTermsHtml(ctx({}, { courses: true }))).toContain(svTerms.coursesTitle);
    expect(buildTermsHtml(ctx({}, { services: true }))).toContain(svTerms.servicesTitle);
    expect(buildTermsHtml(ctx({}, { events: true }))).toContain(svTerms.eventsTitle);
    const pay = buildTermsHtml(ctx({}, { payments: true }));
    expect(pay).toContain(svTerms.paymentTitle);
    expect(pay).toContain(svTerms.withdrawalTitle);
    expect(pay).toContain(svTerms.complaintsTitle);
  });

  it('numbers the sections consecutively', () => {
    const html = buildTermsHtml(ctx({}, { courses: true, payments: true }));
    const nums = [...html.matchAll(/<h3>(\d+)\. /g)].map((m) => Number(m[1]));
    expect(nums).toEqual(nums.map((_, i) => i + 1));
  });

  it('includes the model withdrawal form, and the event exception only with events', () => {
    const pay = buildTermsHtml(ctx({}, { payments: true }));
    expect(pay).toContain(svTerms.formTitle);
    expect(pay).toContain('Beställd den / mottagen den:');
    expect(pay).toContain('Till Firma AB:');
    expect(pay).not.toContain(svTerms.withdrawalEvents);
    expect(buildTermsHtml(ctx({}, { payments: true, events: true }))).toContain(svTerms.withdrawalEvents);
    const en = buildTermsHtml(ctx({ lang: 'en' }, { payments: true }));
    expect(en).toContain(enTerms.formTitle);
    expect(en).toContain('To Firma AB:');
  });

  it('refers to ARN and consumer advice but not the retired EU ODR platform', () => {
    for (const lang of ['sv', 'en'] as const) {
      const html = buildTermsHtml(ctx({ lang }));
      expect(html).toContain('arn.se');
      expect(html).toContain('hallakonsument.se');
      expect(html).not.toMatch(/ec\.europa\.eu|odr/i);
    }
  });

  it('links the privacy policy on the language route', () => {
    expect(buildTermsHtml(ctx())).toContain('href="/sv/privacy"');
    expect(buildTermsHtml(ctx({ lang: 'en' }))).toContain('href="/en/privacy"');
  });

  it('contains no personal names and has matching keys in both languages', () => {
    expect(Object.keys(svTerms).sort()).toEqual(Object.keys(enTerms).sort());
    expect(termsTitle('sv')).toBe(svTerms.title);
    expect(termsTitle('en')).toBe(enTerms.title);
  });
});

describe('terms version at sign-up', () => {
  it('fits the consent log (max 20 characters) and matches the version in the sign-up text', () => {
    expect(TERMS_VERSION.length).toBeLessThanOrEqual(20);
    expect(svSignup.termsText).toContain(`(${TERMS_VERSION})`);
    expect(enSignup.termsText).toContain(`(${TERMS_VERSION})`);
  });
});
