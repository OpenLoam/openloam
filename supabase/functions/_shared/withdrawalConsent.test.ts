// Deno test: deno test --allow-env supabase/functions/_shared/withdrawalConsent.test.ts
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  applyWithdrawalConsent, CONSENT_META, CONSENT_VERSION, checkWithdrawalConsent, consentColumns, consentFromMetadata,
  consentMetadata, insertReceiptNotice, receiptNotice, STRIPE_CUSTOM_TEXT_MAX, stripeSubmitMessage, termsUrl,
  type ConsentKind,
  parseConsentLang,
} from './withdrawalConsent.ts';
import { escapeHtml } from './escapeHtml.ts';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const KINDS: ConsentKind[] = ['course', 'bundle', 'service', 'event'];

Deno.test('private buyer without consent is refused', () => {
  for (const withdrawalConsent of [undefined, false, 'true', 1, null]) {
    const r = checkWithdrawalConsent({ isCompany: false, withdrawalConsent, language: 'sv', kind: 'course' });
    assertEquals(r.ok, false, String(withdrawalConsent));
  }
});

Deno.test('private buyer with consent gets a timestamped consent', () => {
  const r = checkWithdrawalConsent({ isCompany: false, withdrawalConsent: true, language: 'en', kind: 'service', now: NOW });
  assertEquals(r, { ok: true, consent: { at: NOW.toISOString(), version: CONSENT_VERSION, kind: 'service', lang: 'en' } });
});

Deno.test('a buyer in a language without texts of its own gets English', () => {
  const r = checkWithdrawalConsent({ isCompany: false, withdrawalConsent: true, language: 'de', kind: 'event', now: NOW });
  assert(r.ok && r.consent?.lang === 'en');
});

Deno.test('business buyer is never required and records nothing', () => {
  const r = checkWithdrawalConsent({ isCompany: true, withdrawalConsent: undefined, language: 'sv', kind: 'service' });
  assertEquals(r, { ok: true, consent: null });
  assertEquals(consentMetadata(null), {});
});

Deno.test('metadata round trip', () => {
  const r = checkWithdrawalConsent({ isCompany: false, withdrawalConsent: true, language: 'sv', kind: 'bundle', now: NOW });
  assert(r.ok && r.consent);
  const meta = consentMetadata(r.consent);
  assertEquals(Object.keys(meta).sort(), Object.values(CONSENT_META).sort());
  assertEquals(consentFromMetadata(meta), r.consent);
});

Deno.test('consentFromMetadata rejects missing or malformed values', () => {
  assertEquals(consentFromMetadata(null), null);
  assertEquals(consentFromMetadata({}), null);
  assertEquals(consentFromMetadata({ [CONSENT_META.at]: 'not a date', [CONSENT_META.kind]: 'course' }), null);
  assertEquals(consentFromMetadata({ [CONSENT_META.at]: NOW.toISOString(), [CONSENT_META.kind]: 'other' }), null);
});

Deno.test('terms url per language, trailing slash tolerated', () => {
  assertEquals(termsUrl('https://example.org/', 'sv'), 'https://example.org/sv/terms');
  assertEquals(termsUrl('https://example.org', 'en'), 'https://example.org/en/terms');
});

Deno.test('Stripe submit text fits the limit and links the terms, for every kind and language', () => {
  for (const kind of KINDS) for (const lang of ['sv', 'en'] as const) {
    const msg = stripeSubmitMessage(kind, lang, 'https://example.org');
    assert(msg.length <= STRIPE_CUSTOM_TEXT_MAX, `${kind}/${lang}: ${msg.length}`);
    assertStringIncludes(msg, termsUrl('https://example.org', lang));
  }
  assertStringIncludes(stripeSubmitMessage('bundle', 'sv', 'https://x.se'), 'kursen');
  assertStringIncludes(stripeSubmitMessage('bundle', 'sv', 'https://x.se'), 'tjänsten');
});

Deno.test('applyWithdrawalConsent merges metadata and sets custom_text.submit without consent_collection', () => {
  const consent = { at: NOW.toISOString(), version: CONSENT_VERSION, kind: 'course' as const, lang: 'sv' as const };
  const params = { mode: 'payment', metadata: { user_id: 'u1' } };
  const out = applyWithdrawalConsent(params, consent, 'https://example.org');
  assertEquals(out.metadata.user_id, 'u1');
  assertEquals(out.metadata[CONSENT_META.at], NOW.toISOString());
  assertStringIncludes(out.custom_text.submit.message, '/sv/terms');
  assertEquals('consent_collection' in out, false);
  // input untouched
  assertEquals(params.metadata, { user_id: 'u1' });
});

Deno.test('applyWithdrawalConsent leaves params alone for business buyers', () => {
  const params = { mode: 'payment', metadata: { user_id: 'u1' } };
  assertEquals(applyWithdrawalConsent(params, null, 'https://example.org') as unknown, params);
});

Deno.test('receipt notice follows mail language and states the date', () => {
  const consent = { at: NOW.toISOString(), version: CONSENT_VERSION, kind: 'course' as const, lang: 'sv' as const };
  assertStringIncludes(receiptNotice(consent, 'sv')!, 'ångerrätt');
  assertStringIncludes(receiptNotice(consent, 'sv')!, '2026-12-12');
  assertStringIncludes(receiptNotice(consent, 'en')!, 'right of withdrawal');
  assertEquals(receiptNotice(null, 'sv'), null);
});

Deno.test('insertReceiptNotice places an escaped paragraph before the footer', () => {
  const html = '<body><div>content</div><div style="padding:20px 40px 32px;border-top:1px solid #c8ddd2">footer</div></body>';
  const out = insertReceiptNotice(html, 'a <b> & c', escapeHtml);
  assert(out.indexOf('a &lt;b&gt; &amp; c') < out.indexOf('footer'));
  assert(!out.includes('<b>'));
});

Deno.test('insertReceiptNotice falls back to before </body> and to the end', () => {
  assert(insertReceiptNotice('<body>x</body>', 'n', escapeHtml).indexOf('>n<') < insertReceiptNotice('<body>x</body>', 'n', escapeHtml).indexOf('</body>'));
  assert(insertReceiptNotice('plain', 'n', escapeHtml).endsWith('</div>'));
});

import { isMissingConsentColumn } from './consentColumn.ts';
Deno.test('isMissingConsentColumn: only column errors that name withdrawal_consent', () => {
  assertEquals(isMissingConsentColumn({ code: 'PGRST204', message: "Could not find the 'withdrawal_consent_at' column" }), true);
  assertEquals(isMissingConsentColumn({ code: '42703', message: 'column "withdrawal_consent_version" does not exist' }), true);
  assertEquals(isMissingConsentColumn({ code: '42703', message: 'column "coupon_id" does not exist' }), false);
  assertEquals(isMissingConsentColumn({ code: '23505', message: 'withdrawal_consent duplicate' }), false);
  assertEquals(isMissingConsentColumn(null), false);
});

Deno.test('a buyer in another language than Swedish gets the English text', () => {
  assertEquals(['sv', 'en', 'es', 'de', '', undefined, null, 3].map(parseConsentLang), ['sv', 'en', 'en', 'en', 'sv', 'sv', 'sv', 'sv']);
});
