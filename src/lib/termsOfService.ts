import svTerms from '@/i18n/locales/sv/terms.json';
import enTerms from '@/i18n/locales/en/terms.json';
import { route } from '@/lib/routes';
import { legalTexts } from '@/i18n/legalTexts';
import type { AppLanguage } from '@/lib/languages';

/**
 * Neutral default template for the terms of use and terms of sale. It is
 * shown on /villkor until an admin publishes an own version (Admin → Pages →
 * Terms) and is the starting point for "Build with blocks". The template holds
 * no text about a specific person or company: the seller details come from the
 * site settings and the sections follow the active modules (courses, services,
 * events, payments).
 *
 * The function is pure (no React, no i18next) so it can be tested and used by
 * both the page and the template builder. The result is HTML that must always
 * pass through `cleanLessonHtml` before it is shown (the text block does that).
 * This is general information, not legal advice; the operator is responsible
 * for reviewing the text before relying on it.
 */
export type TermsActive = {
  /** Courses module is on. */
  courses: boolean;
  /** Services module is on. */
  services: boolean;
  /** Events (meetings) module is on. */
  events: boolean;
  /** The site may sell (payments module). */
  payments: boolean;
};

export type TermsContext = {
  lang: AppLanguage;
  ownerName: string;
  ownerOrgNr: string;
  ownerAddress: string;
  /** VAT registration number; optional, left out of the seller section when empty. */
  ownerVatNr?: string;
  contactEmail: string;
  active: TermsActive;
};

/**
 * Version of the terms accepted at sign-up. It is logged with the consent
 * (`consents.consent_version`, max 20 characters). Raise it whenever the
 * accepted text changes in a way users must accept again.
 */
export const TERMS_VERSION = 'v1.1';

const textsIn = (lang: AppLanguage) => legalTexts('terms', lang, { sv: svTerms, en: enTerms });

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildTermsHtml(ctx: TermsContext): string {
  const d = textsIn(ctx.lang);
  const { active } = ctx;
  // Values are escaped before insertion; `raw` is already safe HTML (links).
  const tr = (key: string, vars: Record<string, string> = {}, raw: Record<string, string> = {}) =>
    esc(d[key] ?? key).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (k in raw ? raw[k] : esc(vars[k] ?? '')));
  const p = (s: string) => `<p>${s}</p>`;
  const ul = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
  const list = (intro: string, keys: string[]) => p(tr(intro)) + ul(keys.map((k) => tr(k)));
  const paras = (keys: string[], vars: Record<string, string> = {}) => keys.map((k) => p(tr(k, vars))).join('');

  const sections: { title: string; html: string }[] = [];
  const add = (titleKey: string, html: string) => sections.push({ title: tr(titleKey), html });

  const email = ctx.contactEmail.trim();
  const operator = [
    esc(ctx.ownerName.trim()),
    ctx.ownerOrgNr.trim() && tr('operatorOrgNr', { ownerOrgNr: ctx.ownerOrgNr.trim() }),
    ctx.ownerAddress.trim() && tr('operatorAddress', { ownerAddress: ctx.ownerAddress.trim() }),
    ctx.ownerVatNr?.trim() && tr('operatorVatNr', { ownerVatNr: ctx.ownerVatNr.trim() }),
    email && tr('operatorEmail', { contactEmail: email }),
  ].filter(Boolean).join(', ');
  const ownerName = ctx.ownerName.trim();

  add('operatorTitle', p(tr('operatorBody', {}, { operator })));
  add('accountTitle', list('accountIntro', ['accountInfo', 'accountPersonal', 'accountDelete']));
  add('useTitle', list('useIntro', ['useShareLogin', 'useShareMaterial', 'useAbuse', 'useLaw']) + p(tr('usePersonal')));
  add('suspendTitle', p(tr('suspendBody')));
  if (active.courses) {
    add('coursesTitle', paras(['coursesAccess', 'coursesCohort', 'coursesContent', 'coursesResult']));
  }
  if (active.services) {
    add('servicesTitle', paras(['servicesBody', 'servicesChange', 'servicesProvider']));
  }
  if (active.events) {
    add('eventsTitle', paras(['eventsBody', 'eventsChange']));
  }
  if (active.payments) {
    add('paymentTitle', paras(['paymentPrices', 'paymentCard', 'paymentCompany', 'paymentConfirm']));
    // Withdrawal information + model form (Distansavtalslagen 2 kap. 2 §, appendix).
    const form = `<h4>${tr('formTitle')}</h4>`
      + p(tr('formIntro'))
      + p(tr('formTo', { operator: ownerName }))
      + ul(['formWhat', 'formName', 'formAddress', 'formSignature', 'formDate'].map((k) => tr(k)));
    add('withdrawalTitle',
      paras(['withdrawalRight'])
      + p(tr('withdrawalHow', { contactEmail: email }))
      + paras(['withdrawalRefund', 'withdrawalDigital', 'withdrawalService'])
      + (active.events ? p(tr('withdrawalEvents')) : '')
      + p(tr('withdrawalLawNote'))
      + form);
    add('complaintsTitle', p(tr('complaintsBody', { contactEmail: email })));
  }
  add('liabilityTitle', p(tr('liabilityBody')));
  const link = (href: string, label: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  add('disputesTitle', p(tr('disputesBody', {}, {
    arnLink: link('https://www.arn.se', 'arn.se'),
    consumerLink: link('https://www.hallakonsument.se', 'hallakonsument.se'),
  })));
  add('changesTitle', p(tr('changesBody')));
  add('contactTitle', p(tr('contactBody', { contactEmail: email })));

  const privacyLink = `<a href="${route('privacy', ctx.lang)}">${tr('privacyLinkText')}</a>`;
  return `<h2>${tr('title')}</h2>`
    + p(tr('intro', { operator: ownerName }, { privacyLink }))
    + sections.map((s, i) => `<h3>${i + 1}. ${s.title}</h3>${s.html}`).join('');
}

/** Default title of the terms page (admin page name and SEO title). */
export function termsTitle(lang: AppLanguage): string {
  return textsIn(lang).title;
}
