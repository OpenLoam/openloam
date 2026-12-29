// deno test --allow-env supabase/functions/_shared/emailTemplates.test.ts
// The Swedish text must be byte-identical to the templates that were built in before the mails got languages.
// `emailGolden.ts` is generated from the old code with the same input.
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { GOLDEN_SV } from './emailGolden.ts';
import { EMAIL_TEXT, emailLocale, loadPreferredLanguages, pickLanguage, type EmailLang } from './emailI18n.ts';
import {
  buildCampaignFooter, buildEventConfirmationEmail, buildEventReminderDm, buildEventReminderEmail,
  buildFreebieCourseEmail, buildFreebiePdfEmail, buildNewsletterConfirmEmail, buildServiceConfirmationEmail, type EventMailEvent,
} from './emailTemplates.ts';

const GOLDEN = GOLDEN_SV;

const site = {
  siteUrl: 'https://sajt.test', siteDomain: 'sajt.test', senderName: 'Erik Öberg', contactEmail: 'info@sajt.test',
  discordInviteUrl: 'https://discord.gg/abc', discordVoiceUrl: 'https://sajt.test/sv/community',
};
const YEAR = 2026;

const PAID: EventMailEvent = { title: 'Morgonyoga', description: 'Lugn träff', start_time: '2026-12-10T17:00:00Z', duration_minutes: 60, price_type: 'paid', price_sek: 150, location_type: 'online', location_name: 'Röstkanal', location_url: 'https://discord.test/c/1' };
const FREE: EventMailEvent = { title: 'Fri träff', description: null, start_time: null, duration_minutes: null, price_type: 'free', price_sek: null, location_type: 'physical', location_name: null, location_url: null };

// ── pickLanguage ─────────────────────────────────────────────────────────────

Deno.test('pickLanguage: recipient language first, then the site language, then sv', () => {
  assertEquals(pickLanguage({ preferred: 'en', siteDefault: 'sv' }), 'en');
  assertEquals(pickLanguage({ preferred: 'sv', siteDefault: 'en' }), 'sv');
  assertEquals(pickLanguage({ preferred: null, siteDefault: 'en' }), 'en');
  assertEquals(pickLanguage({ preferred: 'xx', siteDefault: 'en' }), 'en');
  assertEquals(pickLanguage({ preferred: undefined, siteDefault: undefined }), 'sv');
  assertEquals(pickLanguage({}), 'sv');
  assertEquals(emailLocale('sv'), 'sv-SE');
  assertEquals(emailLocale('en'), 'en-GB');
});

Deno.test('loadPreferredLanguages: errors and unknown values give an empty map, never an exception', async () => {
  const db = (result: unknown, throws = false) => ({
    from: () => ({ select: () => ({ in: () => { if (throws) throw new Error('nät'); return Promise.resolve(result); } }) }),
  });
  const ok = await loadPreferredLanguages(db({ data: [{ id: 'a', preferred_language: 'en' }, { id: 'b', preferred_language: 'xx' }] }), ['a', 'b', 'x@y.test']);
  assertEquals([...ok.entries()], [['a', 'en']]);
  const originalError = console.error;
  console.error = () => {};
  try {
    assertEquals((await loadPreferredLanguages(db({ data: null, error: { message: 'x' } }), ['a'])).size, 0);
    assertEquals((await loadPreferredLanguages(db(null, true), ['a'])).size, 0);
  } finally {
    console.error = originalError;
  }
});

// ── The catalog: same keys, no missing texts ────────────────────────────

function leafKeys(obj: unknown, prefix = ''): string[] {
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? leafKeys(v, prefix + k + '.') : [prefix + k]);
}

Deno.test('catalog: sv and en have exactly the same keys', () => {
  assertEquals(leafKeys(EMAIL_TEXT.en).sort(), leafKeys(EMAIL_TEXT.sv).sort());
});

Deno.test('catalog: every text gives a non-empty string in both languages (no undefined)', () => {
  for (const lang of ['sv', 'en'] as EmailLang[]) {
    const walk = (o: Record<string, unknown>, path: string) => {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'object' && v !== null) { walk(v as Record<string, unknown>, `${path}${k}.`); continue; }
        const text = String(v);
        assert(text.trim().length > 0, `${lang}:${path}${k} är tom`);
        assert(!text.includes('undefined'), `${lang}:${path}${k} innehåller undefined`);
      }
    };
    walk(EMAIL_TEXT[lang] as unknown as Record<string, unknown>, '');
  }
});

// ── Swedish = today's text ───────────────────────────

Deno.test('event confirmation sv: same as before', () => {
  for (const [key, event] of [['paid', PAID], ['free', FREE]] as const) {
    const m = buildEventConfirmationEmail({ lang: 'sv', site, event, eventDate: '2026-12-10', recipientName: 'Anna Svensson', year: YEAR });
    assertEquals(m.html, GOLDEN[`eventConfirmation.${key}.html`], key);
    assertEquals(m.subject, GOLDEN[`eventConfirmation.${key}.subject`], key);
    assertEquals(m.discordDescription, GOLDEN[`eventConfirmation.${key}.dm`], key);
  }
});

/** The texts are one line each since the language packs; a line break inside a sentence shows as a space. */
const oneLine = (html: string) => html.replace(/\s+/g, ' ');

Deno.test('event reminder sv: same as before', () => {
  for (const rt of ['24h', '1h'] as const) {
    const input = { lang: 'sv' as const, site, reminderType: rt, eventTitle: 'Morgonyoga', startTime: '2026-12-10T17:00:00Z', locationName: null, locationUrl: null, locationType: 'hybrid', durationMinutes: 45, year: YEAR };
    const m = buildEventReminderEmail(input);
    assertEquals(oneLine(m.html), oneLine(GOLDEN[`eventReminder.${rt}.html`]), rt);
    assertEquals(m.subject, GOLDEN[`eventReminder.${rt}.subject`], rt);
  }
});

Deno.test('service confirmation sv: same as before', () => {
  for (const [key, bookingUrl] of [['booking', 'https://cal.test/x'], ['nobooking', null]] as const) {
    const m = buildServiceConfirmationEmail({
      lang: 'sv', site, firstName: 'Anna', serviceTitle: 'Coachingsamtal', bookingUrl,
      serviceUrl: 'https://sajt.test/sv/services/c?payment=success', unsubUrl: 'https://sajt.test/unsubscribe?token=tok', year: YEAR,
    });
    assertEquals(oneLine(m.html), oneLine(GOLDEN[`service.${key}.html`]), key);
    assertEquals(m.subject, GOLDEN[`service.${key}.subject`], key);
  }
});

Deno.test('freebie sv: same as before', () => {
  for (const name of ['Anna', '']) {
    const key = name || 'noname';
    const pdf = buildFreebiePdfEmail({ lang: 'sv', site, name, title: 'Kampanj', downloadUrl: 'https://x.test/f.pdf', unsubToken: 'tok', year: YEAR });
    assertEquals(pdf.html, GOLDEN[`freebiePdf.${key}.html`], key);
    assertEquals(pdf.subject, GOLDEN[`freebiePdf.${key}.subject`], key);
    for (const hasAccount of [true, false]) {
      const k = `freebieCourse.${key}.${hasAccount ? 'account' : 'noaccount'}`;
      const c = buildFreebieCourseEmail({
        lang: 'sv', site, name, courseTitle: 'Kursen', courseUrl: 'https://sajt.test/sv/courses/kursen',
        signupUrl: 'https://sajt.test/signup', hasAccount, unsubToken: 'tok', year: YEAR,
      });
      assertEquals(c.html, GOLDEN[`${k}.html`], k);
      assertEquals(c.subject, GOLDEN[`${k}.subject`], k);
    }
  }
});

Deno.test('campaign page footer sv: same as before', () => {
  for (const category of ['nyheter', 'marknadsforing'] as const) {
    assertEquals(buildCampaignFooter({ lang: 'sv', token: 'tok', category, site, year: YEAR }), GOLDEN[`campaignFooter.${category}`]);
  }
});

// ── English: complete, without Swedish leftovers, with escaping ─────────────────────

function noSwedish(html: string, label: string) {
  for (const word of ['Hej', 'Tack', 'Träff', 'Datum', 'Gå med', 'Avregistrera', 'Hantera', 'Gemenskapssidan', 'Betalning', 'kursen', 'Länken', 'Välkommen', 'Varmt', 'Boka', 'Öppna']) {
    assert(!html.includes(word), `${label}: svensk text kvar: ${word}`);
  }
}

Deno.test('event confirmation en: English text, en-GB date, SEK', () => {
  const m = buildEventConfirmationEmail({ lang: 'en', site, event: PAID, eventDate: '2026-12-10', recipientName: 'Anna', year: YEAR });
  noSwedish(m.html, 'confirmation');
  assert(/^Registration confirmed: Morgonyoga – Thursday,? 10 December 2026$/.test(m.subject), m.subject);
  assertStringIncludes(m.html, "You're registered!");
  assertStringIncludes(m.html, '150 SEK');
  assertStringIncludes(m.html, 'Hi Anna,');
  assertStringIncludes(m.discordDescription, '**Date:**');
  const free = buildEventConfirmationEmail({ lang: 'en', site, event: FREE, eventDate: '2026-12-10', recipientName: 'Anna', year: YEAR });
  assertStringIncludes(free.html, 'the voice channel');
  assertStringIncludes(free.html, 'Free');
});

Deno.test('event reminder en', () => {
  for (const rt of ['24h', '1h'] as const) {
    const input = { lang: 'en' as const, site, reminderType: rt, eventTitle: 'Morgonyoga', startTime: '2026-12-10T17:00:00Z', locationName: null, locationUrl: null, locationType: 'hybrid', durationMinutes: 45, year: YEAR };
    const m = buildEventReminderEmail(input);
    noSwedish(m.html, 'reminder ' + rt);
    assertStringIncludes(m.subject, rt === '1h' ? 'In one hour: Morgonyoga (' : 'Tomorrow: Morgonyoga (');
    assertStringIncludes(buildEventReminderDm(input).description, '**Date:**');
  }
});

Deno.test('service confirmation en', () => {
  const m = buildServiceConfirmationEmail({
    lang: 'en', site, firstName: null, serviceTitle: 'Coaching', bookingUrl: 'https://cal.test/x',
    serviceUrl: 'https://sajt.test/sv/services/c?payment=success', unsubUrl: 'https://sajt.test/unsubscribe?token=tok', year: YEAR,
  });
  noSwedish(m.html, 'service');
  assertEquals(m.subject, 'Payment confirmed – Coaching');
  assertStringIncludes(m.html, 'Hi there!');
  assertStringIncludes(m.html, '<html lang="en">');
});

Deno.test('freebie en and campaign page footer en', () => {
  const pdf = buildFreebiePdfEmail({ lang: 'en', site, name: 'Anna', title: 'Guide', downloadUrl: 'https://x.test/f.pdf', unsubToken: 'tok', year: YEAR });
  noSwedish(pdf.html, 'freebie pdf');
  assertEquals(pdf.subject, 'Your freebie: Guide');
  const course = buildFreebieCourseEmail({ lang: 'en', site, name: null, courseTitle: 'Kurs', courseUrl: 'https://sajt.test/sv/courses/k', signupUrl: 'https://sajt.test/signup', hasAccount: false, unsubToken: 'tok', year: YEAR });
  noSwedish(course.html, 'freebie course');
  assertEquals(course.subject, 'Your free course: Kurs');
  assertStringIncludes(course.html, '<p>Hi!</p>');
  for (const category of ['nyheter', 'marknadsforing'] as const) {
    const f = buildCampaignFooter({ lang: 'en', token: 'tok', category, site, year: YEAR });
    noSwedish(f, 'footer ' + category);
    // The link target is unchanged (the category names are stored identifiers).
    assertStringIncludes(f, 'category=' + category);
  }
});

Deno.test('all interpolated text is escaped, in both languages', () => {
  const evil = '<img src=x onerror=alert(1)>';
  for (const lang of ['sv', 'en'] as EmailLang[]) {
    const event = { ...PAID, title: evil, description: evil, location_name: evil };
    const a = buildEventConfirmationEmail({ lang, site, event, eventDate: '2026-12-10', recipientName: evil, year: YEAR });
    const b = buildEventReminderEmail({ lang, site, reminderType: '1h', eventTitle: evil, startTime: '2026-12-10T17:00:00Z', locationName: evil, locationUrl: null, locationType: 'online', durationMinutes: 5, year: YEAR });
    const c = buildServiceConfirmationEmail({ lang, site, firstName: evil, serviceTitle: evil, bookingUrl: null, serviceUrl: 'https://s.test', unsubUrl: 'https://s.test/u', year: YEAR });
    const d = buildFreebiePdfEmail({ lang, site, name: evil, title: evil, downloadUrl: 'https://x.test/f.pdf', unsubToken: 't', year: YEAR });
    const e = buildFreebieCourseEmail({ lang, site, name: evil, courseTitle: evil, courseUrl: 'https://s.test', signupUrl: 'https://s.test/signup', hasAccount: true, unsubToken: 't', year: YEAR });
    for (const html of [a.html, b.html, c.html, d.html, e.html]) {
      assert(!html.includes('<img'), `${lang}: oescapad HTML`);
      assertStringIncludes(html, '&lt;img');
    }
    // Subject lines are plain text, without HTML escaping.
    assertStringIncludes(a.subject, evil);
    assertNotEquals(c.subject.includes('&lt;'), true);
  }
});

Deno.test('event reminder Discord DM sv: same text as before', () => {
  const input = { lang: 'sv' as const, site, reminderType: '1h' as const, eventTitle: 'Morgonyoga', startTime: '2026-12-10T17:00:00Z', locationName: null, locationUrl: null, locationType: 'hybrid', durationMinutes: 45, year: YEAR };
  const dm = buildEventReminderDm(input);
  assertEquals(dm.title, '⏰ Om en timme: Morgonyoga');
  assertEquals(dm.description, '**Datum:** torsdag 10 december\n**Tid:** 18:00\n**Längd:** 45 min\n\nVi ses i [röstkanalen](https://sajt.test/sv/community) på Discord!\n[Gemenskapssidan](https://sajt.test/sv/community)');
});

Deno.test('amount en: formatted with en-GB, sv unchanged', () => {
  const big = { ...PAID, price_sek: 1500 };
  const en = buildEventConfirmationEmail({ lang: 'en', site, event: big, eventDate: '2026-12-10', recipientName: 'A', year: YEAR });
  assertStringIncludes(en.html, '1,500 SEK');
  const sv = buildEventConfirmationEmail({ lang: 'sv', site, event: big, eventDate: '2026-12-10', recipientName: 'A', year: YEAR });
  assertStringIncludes(sv.html, '1500 kr');
});

Deno.test('newsletter confirmation: link, escaped text, both languages, no link without pending consent', () => {
  const url = 'https://sajt.test/bekrafta-prenumeration?token=abc_DEF-123';
  for (const lang of ['sv', 'en'] as EmailLang[]) {
    const m = buildNewsletterConfirmEmail({ lang, site, name: '<img src=x>', confirmUrl: url, year: YEAR });
    assertStringIncludes(m.html, 'href="' + url + '"');
    assert(!m.html.includes('<img'), lang + ': oescapat namn');
    if (lang === 'en') noSwedish(m.html, 'confirm en');
    const withBlock = buildFreebiePdfEmail({ lang, site, name: 'Anna', title: 'T', downloadUrl: 'https://x.test/f.pdf', unsubToken: 't', year: YEAR, confirmUrl: url });
    assertStringIncludes(withBlock.html, 'href="' + url + '"');
    const without = buildFreebiePdfEmail({ lang, site, name: 'Anna', title: 'T', downloadUrl: 'https://x.test/f.pdf', unsubToken: 't', year: YEAR });
    assert(!without.html.includes('bekrafta-prenumeration'), lang + ': länk utan väntande samtycke');
  }
});
