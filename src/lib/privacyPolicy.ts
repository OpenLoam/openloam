import svIntegritet from '@/i18n/locales/sv/integritet.json';
import enIntegritet from '@/i18n/locales/en/integritet.json';
import { PURCHASE_MIN_YEARS } from '@/lib/purchaseRetention';
import { route } from '@/lib/routes';
import { legalTexts } from '@/i18n/legalTexts';
import type { AppLanguage } from '@/lib/languages';
import type { MailProviderId } from '@/lib/mailProvider';

/**
 * Neutral default template for the privacy policy. It is shown at
 * /integritet until the admin publishes a version of their own (Admin → Pages →
 * Privacy policy), and is also the starting point when the admin chooses "Build with
 * blocks". The template contains no text about a particular person or a particular
 * company: the details come from the site settings and the list of
 * sub-processors follows which modules and integrations are active.
 *
 * The function is pure (no React, no i18next) so that it can be tested and
 * used by both the page and the template builder. The result is HTML that must always
 * go through `cleanLessonHtml` before it is displayed (the text block does that).
 */
export type PrivacyActive = {
  /** The site may sell (the payments module). */
  stripe: boolean;
  /** The course module is on (course videos are delivered by Bunny). */
  bunny: boolean;
  /** Time booking (Cal.com) is configured. */
  cal: boolean;
  /** A Discord server is configured. */
  discord: boolean;
  /** Turnstile (CAPTCHA) is configured. */
  turnstile: boolean;
  /** Google Analytics is configured. */
  analytics: boolean;
  /**
   * Payments go via a Stripe Connect platform: the platform's name when the connection is
   * active, otherwise omitted. The platform is then a sub-processor in addition to Stripe.
   */
  stripePlatform?: string;
  /** The campaign module is on (leads, campaign emails). Omitted = off. */
  campaigns?: boolean;
  /** The events module is on (event sign-ups). Omitted = off. */
  events?: boolean;
  /** The services module is on (service bookings). Omitted = off. */
  services?: boolean;
  /** The reviews module is on (reviews published with a name). Omitted = off. */
  reviews?: boolean;
  /** At least one instructor shows a page about themselves. Omitted = no. */
  instructorPages?: boolean;
  /** Instructor fees have been set up at some point (`admin_settings.instructor_billing` is saved). Omitted = no. */
  instructorFees?: boolean;
  /** There are comments from the previous blog under the posts. Omitted = no. */
  commentArchive?: boolean;
  /** The email service in use (`admin_settings.mail_provider`). Omitted = Resend, like the mail layer. */
  mailProvider?: MailProviderId;
};

/**
 * Default retention periods. Leads and email logs can be changed in admin
 * (`admin_settings.retention`, `src/lib/retention.ts`); the template shows the configured values via
 * `PrivacyContext.retention` and falls back to these. Events and bookings are fixed.
 * The purge runs in the database (`purge_expired_data()`). A changed event or booking period needs a new
 * migration; `src/test/retentionPurge.test.ts` keeps them in sync.
 */
export const RETENTION = {
  /** Leads without activity, in months. */
  leadMonths: 24,
  /** Email and reminder logs, in months. */
  mailLogMonths: 12,
  /** Event sign-ups, in months after the event's date (decision 2026-12-13). */
  eventMonths: 12,
  /** Service bookings, in years after the booked time = the complaint period in the Swedish Consumer Services Act (decision 2026-12-13). */
  bookingYears: 3,
} as const;

export type PrivacyContext = {
  lang: AppLanguage;
  ownerName: string;
  ownerOrgNr: string;
  ownerAddress: string;
  contactEmail: string;
  botName: string;
  active: PrivacyActive;
  /** Configured retention periods for leads and email logs. Omitted = the defaults in RETENTION. */
  retention?: { leadsMonths: number; logsMonths: number };
  /** Years that purchase records are kept (`admin_settings.purchase_retention`). Omitted = 7. */
  purchaseYears?: number;
};

const textsIn = (lang: AppLanguage) => legalTexts('integritet', lang, { sv: svIntegritet, en: enIntegritet });

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildPrivacyHtml(ctx: PrivacyContext): string {
  const d = textsIn(ctx.lang);
  const { active } = ctx;
  // The values are escaped before insertion; `raw` is already safe HTML (links).
  const tr = (key: string, vars: Record<string, string> = {}, raw: Record<string, string> = {}) =>
    esc(d[key] ?? key).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (k in raw ? raw[k] : esc(vars[k] ?? '')));
  const p = (s: string) => `<p>${s}</p>`;
  const ul = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
  const list = (intro: string, keys: string[], vars: Record<string, string> = {}) =>
    p(tr(intro)) + ul(keys.map((k) => tr(k, vars)));

  const retentionVars = Object.fromEntries(Object.entries({
    ...RETENTION,
    leadMonths: ctx.retention?.leadsMonths ?? RETENTION.leadMonths,
    mailLogMonths: ctx.retention?.logsMonths ?? RETENTION.mailLogMonths,
    purchaseYears: ctx.purchaseYears ?? PURCHASE_MIN_YEARS,
  }).map(([k, v]) => [k, String(v)]));
  // Table cells: all values go through tr() and are therefore escaped.
  const table = (head: string[], rows: string[][]) =>
    `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`
    + `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const procRow = (name: string): string[] =>
    ['Purpose', 'Data', 'Basis', 'Retention'].map((col) => tr(`proc${name}${col}`, retentionVars));

  const sections: { title: string; html: string }[] = [];
  const add = (titleKey: string, html: string) => sections.push({ title: tr(titleKey), html });

  const email = ctx.contactEmail.trim();
  const controller = [
    ctx.ownerName.trim(),
    ctx.ownerOrgNr.trim() && tr('controllerOrgNr', { ownerOrgNr: ctx.ownerOrgNr.trim() }),
    ctx.ownerAddress.trim() && tr('controllerAddress', { ownerAddress: ctx.ownerAddress.trim() }),
    email && tr('controllerEmail', { contactEmail: email }),
  ].filter(Boolean);
  // The name is escaped here; the other parts are already escaped by tr().
  controller[0] = esc(controller[0] as string);
  add('controllerTitle', p(tr('controllerBody', {}, { controller: controller.join(', ') })));

  add('collectTitle', list('collectIntro', [
    'collectAccount', 'collectProgress', 'collectEmailPrefs', 'collectReflections',
    ...(active.stripe ? ['collectOrders'] : []),
    ...(active.cal ? ['collectBookings'] : []),
    'collectTech',
    ...(active.analytics ? ['collectAnalytics'] : []),
  ]));
  add('useTitle', list('useIntro', ['useProvide', 'useInform', 'useMarketing', 'useImprove']));
  add('basisTitle', list('basisIntro', ['basisContract', active.analytics ? 'basisConsent' : 'basisConsentNoAnalytics', 'basisInterest']));
  add('retentionTitle', p(tr('retentionBody'))
    + (active.instructorFees ? p(tr('retentionInstructorFees', retentionVars)) : '')
    + (active.commentArchive ? p(tr('retentionComments')) : ''));
  add('procTitle',
    p(tr('procIntro'))
    + table(
      ['procColPurpose', 'procColData', 'procColBasis', 'procColRetention'].map((k) => tr(k)),
      [
        procRow('Account'),
        procRow('Consent'),
        procRow('MailLog'),
        ...(active.bunny ? [procRow('Course'), procRow('Certificate')] : []),
        ...(active.stripe ? [procRow('Orders')] : []),
        ...(active.campaigns ? [procRow('Leads')] : []),
        ...(active.events ? [procRow('Events')] : []),
        ...(active.services ? [procRow('Services')] : []),
        ...(active.reviews ? [procRow('Reviews')] : []),
        ...(active.instructorPages ? [procRow('InstructorPages')] : []),
      ],
    )
    + p(tr('procOutro')));
  add('shareTitle',
    list('shareIntro', [
      'shareSupabase', 'shareVercel', active.mailProvider === 'brevo' ? 'shareBrevo' : 'shareResend',
      ...(active.stripe ? ['shareStripe'] : []),
      ...(active.stripe && active.stripePlatform ? ['shareStripePlatform'] : []),
      ...(active.bunny ? ['shareBunny'] : []),
      ...(active.cal ? ['shareCal'] : []),
      ...(active.discord ? ['shareDiscord'] : []),
      ...(active.turnstile ? ['shareTurnstile'] : []),
      ...(active.analytics ? ['shareAnalytics'] : []),
    ], { platformName: active.stripePlatform ?? '' }) + p(tr('shareOutro')));
  const providers: { name: string; role: string; where: string }[] = [
    { name: 'Supabase', role: 'roleProcessor', where: 'whereSupabase' },
    { name: 'Vercel', role: 'roleProcessor', where: 'whereVercel' },
    active.mailProvider === 'brevo'
      ? { name: 'Brevo', role: 'roleProcessor', where: 'whereBrevo' }
      : { name: 'Resend', role: 'roleProcessor', where: 'whereUs' },
    ...(active.stripe ? [{ name: 'Stripe', role: 'roleStripe', where: 'whereStripe' }] : []),
    ...(active.stripe && active.stripePlatform ? [{ name: active.stripePlatform, role: 'roleProcessor', where: 'wherePlatform' }] : []),
    ...(active.bunny ? [{ name: 'Bunny', role: 'roleProcessor', where: 'whereBunny' }] : []),
    ...(active.cal ? [{ name: 'Cal.com', role: 'roleProcessor', where: 'whereUs' }] : []),
    ...(active.discord ? [{ name: 'Discord', role: 'roleDiscord', where: 'whereUs' }] : []),
    ...(active.turnstile ? [{ name: 'Cloudflare (Turnstile)', role: 'roleProcessor', where: 'whereUs' }] : []),
    ...(active.analytics ? [{ name: 'Google Analytics', role: 'roleGoogle', where: 'whereUs' }] : []),
  ];
  add('provTitle',
    p(tr('provIntro'))
    + table(
      ['provColName', 'provColRole', 'provColWhere'].map((k) => tr(k)),
      // The name (may be the platform's free-form name) is escaped directly; the rest via tr().
      providers.map((x) => [esc(x.name), tr(x.role), tr(x.where)]),
    ));
  add('rightsTitle',
    list('rightsIntro', ['rightsAccess', 'rightsRectify', 'rightsErase', 'rightsObject', 'rightsRestrict', 'rightsPortability'])
    + p(tr('rightsOutro', { contactEmail: email })));
  add('cookiesTitle',
    p(tr('cookiesBody')) + p(tr('cookiesEmbeds')) + (active.analytics ? p(tr('cookiesAnalytics')) + p(tr('cookiesWithdraw')) : ''));
  const profileLink = `<a href="${route('appProfile', ctx.lang)}">${tr('deleteProfileLink')}</a>`;
  add('deleteTitle', p(tr('deleteBody', retentionVars, { profileLink })));
  add('contactTitle', p(tr('contactBody', { contactEmail: email })));
  add('changesTitle', p(tr('changesBody')));
  if (active.discord) {
    const discordLink = '<a href="https://discord.com/privacy" target="_blank" rel="noopener noreferrer">discord.com/privacy</a>';
    add('discordTitle',
      p(tr('discordBody1')) + p(tr('discordBody2')) + p(tr('discordBody3', { botName: ctx.botName }))
      + p(tr('discordBody4')) + p(tr('discordBody5', {}, { discordLink })));
  }

  return `<h2>${tr('title')}</h2>`
    + sections.map((s, i) => `<h3>${i + 1}. ${s.title}</h3>${s.html}`).join('');
}

/** The default title of the policy page (the admin page's name and SEO title). */
export function privacyTitle(lang: AppLanguage): string {
  return textsIn(lang).title;
}
