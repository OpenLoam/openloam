import svAccessibility from '@/i18n/locales/sv/accessibility.json';
import enAccessibility from '@/i18n/locales/en/accessibility.json';
import { route } from '@/lib/routes';
import { legalTexts } from '@/i18n/legalTexts';
import { languageLocale, type AppLanguage } from '@/lib/languages';

/**
 * Neutral default template for the accessibility statement. It is shown on
 * /tillganglighet until an admin publishes an own version (Admin → Pages →
 * Accessibility statement) and is the starting point for "Build with blocks". The text
 * holds nothing about a specific person or company: the operator name and contact
 * details come from the site settings. The known-shortcomings list is a placeholder
 * the operator must replace after a real review; this is general information, not
 * legal advice.
 *
 * Pure (no React, no i18next) so the page and the template builder can share it. The
 * result is HTML that must pass through `cleanLessonHtml`/`renderSafeHtml` before it is
 * shown (the text block does that).
 */
export type AccessibilityContext = {
  lang: AppLanguage;
  ownerName: string;
  contactEmail: string;
  /** Statement date as YYYY-MM-DD. Defaults to `ACCESSIBILITY_TEMPLATE_DATE`. */
  date?: string;
};

/** Date the template text was last reviewed; shown until the operator sets an own date. */
export const ACCESSIBILITY_TEMPLATE_DATE = '2026-12-18';

const textsIn = (lang: AppLanguage) => legalTexts('accessibility', lang, { sv: svAccessibility, en: enAccessibility });

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function formatDate(iso: string, lang: AppLanguage): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Intl.DateTimeFormat(languageLocale(lang), { dateStyle: 'long', timeZone: 'UTC' }).format(d);
}

export function buildAccessibilityHtml(ctx: AccessibilityContext): string {
  const d = textsIn(ctx.lang);
  // Values are escaped before insertion; `raw` is already safe HTML (links).
  const tr = (key: string, vars: Record<string, string> = {}, raw: Record<string, string> = {}) =>
    esc(d[key] ?? key).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (k in raw ? raw[k] : esc(vars[k] ?? '')));
  const p = (s: string) => `<p>${s}</p>`;
  const ul = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

  const email = ctx.contactEmail.trim();
  const operator = ctx.ownerName.trim() || d.operatorFallback;
  const contactLink = `<a href="${route('contact', ctx.lang)}">${tr('contactLinkText')}</a>`;
  const emailLink = email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : '';
  const authorityLink = `<a href="https://www.pts.se" target="_blank" rel="noopener noreferrer">${tr('authorityLinkText')}</a>`;

  const feedbackItems = [
    emailLink && tr('feedbackEmail', {}, { contactEmail: emailLink }),
    tr('feedbackForm', {}, { contactLink }),
  ].filter(Boolean);

  const sections: { title: string; html: string }[] = [
    { title: tr('commitmentTitle'), html: p(tr('commitmentBody')) },
    { title: tr('statusTitle'), html: p(tr('statusBody')) },
    {
      title: tr('knownTitle'),
      html: p(tr('knownIntro')) + ul([tr('knownContent'), tr('knownEmbeds'), tr('knownOlder')]) + p(`<em>${tr('knownPlaceholder')}</em>`),
    },
    { title: tr('feedbackTitle'), html: p(tr('feedbackBody')) + ul(feedbackItems) },
    { title: tr('authorityTitle'), html: p(tr('authorityBody', {}, { authorityLink })) + p(`<em>${tr('authorityPlaceholder')}</em>`) },
    { title: tr('dateTitle'), html: p(tr('dateBody', { date: formatDate(ctx.date ?? ACCESSIBILITY_TEMPLATE_DATE, ctx.lang) })) },
  ];

  return `<h2>${tr('title')}</h2>`
    + p(tr('intro', { operator }))
    + sections.map((s) => `<h3>${s.title}</h3>${s.html}`).join('');
}

/** Default title of the page (admin page name and SEO title). */
export function accessibilityTitle(lang: AppLanguage): string {
  return textsIn(lang).title;
}
