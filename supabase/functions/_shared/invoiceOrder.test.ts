// Deno test: deno test --allow-env supabase/functions/_shared/invoiceOrder.test.ts
import { emailLang } from './emailI18n.ts';
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  adminInvoiceMailHtml, buyerInvoiceMailHtml, buyerInvoiceMailSubject, invoiceAmounts, isValidOrgNr, validateInvoiceDetails,
} from './invoiceOrder.ts';
import { DEFAULT_TAX_PROFILE } from './taxProfile.ts';

const good = { name: ' Test AB ', orgNr: '556677-8899', address: 'Gatan 1\n111 22 Stad', email: 'ekonomi@test.test', reference: ' Anna ' };

Deno.test('valid details are trimmed', () => {
  const r = validateInvoiceDetails(good, DEFAULT_TAX_PROFILE);
  assert(r.ok);
  assertEquals(r.details, { companyName: 'Test AB', orgNr: '556677-8899', address: 'Gatan 1\n111 22 Stad', email: 'ekonomi@test.test', reference: 'Anna' });
});

Deno.test('reference is optional', () => {
  const r = validateInvoiceDetails({ ...good, reference: undefined }, DEFAULT_TAX_PROFILE);
  assert(r.ok);
  assertEquals(r.details.reference, '');
});

Deno.test('every required field is validated', () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ ...good, name: '' }, 'invalid_company_name'],
    [{ ...good, name: 'x'.repeat(201) }, 'invalid_company_name'],
    [{ ...good, orgNr: '123' }, 'invalid_org_nr'],
    [{ ...good, address: 'x' }, 'invalid_address'],
    [{ ...good, email: 'inte-en-mejl' }, 'invalid_email'],
    [{ ...good, reference: 'x'.repeat(101) }, 'invalid_reference'],
  ];
  for (const [input, error] of cases) {
    assertEquals(validateInvoiceDetails(input, DEFAULT_TAX_PROFILE), { ok: false, error }, error);
  }
  for (const bad of [null, undefined, 'text', 5, []]) {
    assertEquals(validateInvoiceDetails(bad, DEFAULT_TAX_PROFILE).ok, false);
  }
});

Deno.test('Swedish org number: with/without hyphen and SE VAT; other country: careful character check', () => {
  for (const ok of ['556677-8899', '5566778899', 'SE556677889901', 'se 556677 889901']) assert(isValidOrgNr(ok, 'SE'), ok);
  for (const bad of ['55667-78899', 'SE5566778899', 'abcdefghij', '', '<script>']) assert(!isValidOrgNr(bad, 'SE'), bad);
  assert(isValidOrgNr('DE 123456789', 'DE'));
  assert(!isValidOrgNr('<b>', 'DE'));
  assert(!isValidOrgNr('12', 'DE'));
});

Deno.test('amounts: tax at the profile rate, no tax when unregistered or rate 0', () => {
  assertEquals(invoiceAmounts(80000, DEFAULT_TAX_PROFILE), { netCents: 80000, taxRate: 25, taxCents: 20000, grossCents: 100000 });
  assertEquals(invoiceAmounts(12345, { ...DEFAULT_TAX_PROFILE, rate: 6 }), { netCents: 12345, taxRate: 6, taxCents: 741, grossCents: 13086 });
  assertEquals(invoiceAmounts(80000, { ...DEFAULT_TAX_PROFILE, registered: false }), { netCents: 80000, taxRate: 0, taxCents: 0, grossCents: 80000 });
  assertEquals(invoiceAmounts(80000, { ...DEFAULT_TAX_PROFILE, rate: 0 }).grossCents, 80000);
});

Deno.test('the mail escapes service title and company details', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const input = {
    itemTitle: evil, buyerEmail: 'a@b.test',
    details: { companyName: evil, orgNr: '556677-8899', address: `${evil}\nRad 2`, email: 'e@b.test', reference: evil },
    amounts: invoiceAmounts(80000, DEFAULT_TAX_PROFILE), taxName: 'moms', currency: 'SEK', couponCode: evil,
  };
  for (const html of [adminInvoiceMailHtml(input), buyerInvoiceMailHtml({ ...input, siteName: evil })]) {
    assert(!html.includes('<img'), 'oescapad HTML i mejlet');
    assertStringIncludes(html, '&lt;img');
  }
  assertStringIncludes(adminInvoiceMailHtml(input), 'SEK');
});

const langInput = {
  itemTitle: 'Coaching', buyerEmail: 'a@b.test',
  details: { companyName: 'Test AB', orgNr: '556677-8899', address: 'Gatan 1', email: 'e@b.test', reference: '' },
  amounts: invoiceAmounts(80000, DEFAULT_TAX_PROFILE), taxName: 'VAT', currency: 'SEK', couponCode: null,
  siteName: 'Sajten',
};

Deno.test('buyer mail in Swedish and English, with a subject line', () => {
  assertStringIncludes(buyerInvoiceMailHtml({ ...langInput, lang: 'sv' }), 'Tack för din beställning');
  assertStringIncludes(buyerInvoiceMailHtml({ ...langInput, lang: 'sv' }), 'Totalt att betala');
  const en = buyerInvoiceMailHtml({ ...langInput, lang: 'en' });
  assertStringIncludes(en, 'Thank you for your order');
  assertStringIncludes(en, 'Total to pay');
  assert(!en.includes('Tack för'));
  assertEquals(buyerInvoiceMailSubject('sv', 'Coaching'), 'Din beställning: Coaching');
  assertEquals(buyerInvoiceMailSubject('en', 'Coaching'), 'Your order: Coaching');
  // without lang ⇒ Swedish
  assertStringIncludes(buyerInvoiceMailHtml(langInput), 'Tack för din beställning');
});

Deno.test('emailLang: en ⇒ en, anything else ⇒ sv', () => {
  assertEquals(emailLang('en'), 'en');
  for (const v of ['sv', 'xx', '', null, undefined, 5]) assertEquals(emailLang(v), 'sv');
});

Deno.test('English buyer mail also escapes', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = buyerInvoiceMailHtml({ ...langInput, itemTitle: evil, siteName: evil, lang: 'en' });
  assert(!html.includes('<img'));
  assertStringIncludes(html, '&lt;img');
});

Deno.test('the course mail: label, access link and escaping', () => {
  const evil = '"><script>x</script>';
  const input = { ...langInput, kind: 'course' as const, accessUrl: `https://ex.se/app/kurs/${evil}` };
  const admin = adminInvoiceMailHtml(input);
  assertStringIncludes(admin, '(kurs)');
  assertStringIncludes(admin, '>Kurs<');
  assert(!adminInvoiceMailHtml(langInput).includes('>Kurs<'), 'tjänstemejlet ska inte säga Kurs');
  const sv = buyerInvoiceMailHtml({ ...input, siteName: 'S' });
  assertStringIncludes(sv, 'Du har åtkomst direkt');
  assert(!sv.includes('<script>'), 'oescapad länk');
  assertStringIncludes(buyerInvoiceMailHtml({ ...input, siteName: 'S', lang: 'en' }), 'You have access right away');
  assert(!buyerInvoiceMailHtml({ ...langInput, siteName: 'S' }).includes('åtkomst direkt'), 'ingen länk utan accessUrl');
});
