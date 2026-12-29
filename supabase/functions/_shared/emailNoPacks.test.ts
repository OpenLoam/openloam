// A site with English only. Skipped as long as a pack is in emailTexts.generated.ts; CI runs it after
// `node scripts/lang/lang.mjs generate --none`.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { buildNotification } from '../admin-notify/notifications.ts';
import { buildCoursePurchaseEmail, buildInactivityEmail, buildModuleReminderEmail } from './courseEmails.ts';
import { buildFooter } from './emailFooter.ts';
import { adminMailLang, EMAIL_TEXT, emailLang, pickLanguage } from './emailI18n.ts';
import { EMAIL_PACKS } from './emailTexts.generated.ts';
import { siteLang } from './sitePaths.ts';
import { buildWelcomeEmail } from './welcomeEmail.ts';

const ignore = Object.keys(EMAIL_PACKS).length > 0;
const cfg = { siteUrl: 'https://site.test', siteDomain: 'site.test', senderName: 'Sam', contactEmail: 'info@site.test' };

Deno.test({ name: 'no packs: every language choice gives English', ignore, fn() {
  assertEquals(Object.keys(EMAIL_TEXT), ['en']);
  for (const v of ['sv', 'en', 'de', '', null, undefined]) {
    assertEquals(emailLang(v), 'en');
    assertEquals(pickLanguage({ preferred: v, siteDefault: v }), 'en');
  }
  assertEquals(adminMailLang(), 'en');
  assertEquals(siteLang(undefined), 'en');
} });

Deno.test({ name: 'no packs: mail about a Swedish course is in English', ignore, fn() {
  const course = { title: 'Yoga', slug: 'yoga', description: '', language: 'sv', coaching_cal_url: 'https://cal.test/x' };
  const reminder = { course_language: 'sv', course_title: 'Yoga', course_slug: 'yoga', module_title: 'One', unlock_at: '2027-01-10T09:00:00Z', never_started: true, unsubscribe_token: 't' };
  const mails = [
    buildWelcomeEmail({ cfg: cfg as Parameters<typeof buildWelcomeEmail>[0]['cfg'], course, name: 'Kim', unsubscribeToken: 't', cohort: { name: '', start_date: '2027-01-10' }, variant: 'added', setPasswordUrl: 'https://site.test/p', stepwise: true }),
    buildModuleReminderEmail(reminder, cfg),
    buildInactivityEmail(reminder, cfg),
    buildCoursePurchaseEmail({ course, name: 'Kim', isBundle: true, unsubUrl: 'https://site.test/u' }, cfg),
    buildNotification('new_booking', { service_name: 'S', name: 'Kim', email: 'kim@test.test', message: 'm' }, 'site.test'),
    { subject: '', html: buildFooter('t', 'nyheter', 'Sam', cfg.siteUrl, cfg.siteDomain, cfg.contactEmail, emailLang('sv')) },
  ];
  for (const m of mails) {
    assert(!/[åäöÅÄÖ]|lang="sv"|\/app\/kurs\//.test(m.subject + m.html), m.html);
    assert(!m.html.includes('{{'), m.html);
  }
} });
