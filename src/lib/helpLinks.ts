import { siteConfig } from '@/config/site';
import { sanitizeHref } from '@/lib/navigation';
import { PACK_LANGUAGES } from '@/i18n/installedLanguages.generated';

/**
 * Help pages and support link in admin.
 *
 * The help texts (English in `docs/help/en`, others in `language-packs/<code>/help`) are published on the platform's
 * shared site, not in each installation. Admin links there with a "?" per
 * tab. The base URL (`VITE_HELP_BASE_URL`) and support address (`VITE_SUPPORT_EMAIL`)
 * are optional: if they are missing, no "?" and no support link respectively are shown.
 */
export const HELP_TOPICS = [
  'create-course',
  'cohorts-and-drip',
  'coupons-and-campaigns',
  'connect-stripe',
  'discord',
  'custom-domain',
  'design-and-menu',
  'page-builder',
  'remove-participants',
  'export-import',
  'move-blog',
  'ai-assistant',
  'media-library',
  'purchase-records',
  'instructor-page',
] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

/**
 * Admin tab id (stored identifiers, never rename) ⇒ the help page's slug.
 * Tabs without an entry get no "?". Other topics are reached via links between the pages.
 */
export const TAB_HELP: Readonly<Record<string, HelpTopic>> = {
  kurser: 'create-course',
  deltagare: 'remove-participants',
  betalningar: 'connect-stripe',
  kuponger: 'coupons-and-campaigns',
  kampanjer: 'coupons-and-campaigns',
  sidor: 'page-builder',
  design: 'design-and-menu',
  installningar: 'custom-domain',
  blogg: 'move-blog',
  media: 'media-library',
  utbildarsida: 'instructor-page',
};

export function helpTopicForTab(tab: string): HelpTopic | null {
  return Object.prototype.hasOwnProperty.call(TAB_HELP, tab) ? TAB_HELP[tab] : null;
}

/** The help page's language: the user's, if its pack is installed and has the page, otherwise English. */
export function helpLang(language: string, topic?: HelpTopic): string {
  const code = language.toLowerCase().split(/[-_]/)[0];
  return PACK_LANGUAGES.some((l) => l.code === code && l.help && !(topic && l.missingHelp?.includes(topic))) ? code : 'en';
}

/**
 * `<base>/<language>/<slug>`. The base URL must be `https://` (via `sanitizeHref`);
 * missing or invalid base ⇒ `null` (no link).
 */
export function helpTopicUrl(
  topic: HelpTopic,
  language: string,
  baseUrl: string | undefined = siteConfig.helpBaseUrl,
): string | null {
  const safe = sanitizeHref(baseUrl);
  if (!safe || !safe.external) return null;
  const base = safe.href.replace(/\/+$/, '');
  return `${base}/${helpLang(language, topic)}/${topic}`;
}

/** The help page for an admin tab, or `null` (no "?") for a tab without one. */
export function helpUrl(
  tab: string,
  language: string,
  baseUrl: string | undefined = siteConfig.helpBaseUrl,
): string | null {
  const topic = helpTopicForTab(tab);
  return topic ? helpTopicUrl(topic, language, baseUrl) : null;
}

const EMAIL_RE = /^[^\s@<>"',;:]+@[^\s@<>"',;:]+\.[^\s@<>"',;:]+$/;

export type SupportMailLabels = {
  subject: string;
  intro: string;
  site: string;
  tab: string;
  browser: string;
  language: string;
};

export type SupportMailInput = {
  email: string | undefined;
  siteUrl: string;
  tab: string;
  userAgent: string;
  language: string;
  labels: SupportMailLabels;
};

/**
 * Pre-filled `mailto:` to support. Contains only the site's URL, the current
 * tab, the browser's user agent and language, no personal data. A missing or
 * invalid address ⇒ `null` (the link is hidden).
 */
export function buildSupportMailto(input: SupportMailInput): string | null {
  const email = (input.email ?? '').trim();
  if (!EMAIL_RE.test(email)) return null;
  const { labels } = input;
  const body = [
    labels.intro,
    '',
    '',
    '---',
    `${labels.site}: ${input.siteUrl}`,
    `${labels.tab}: ${input.tab}`,
    `${labels.browser}: ${input.userAgent}`,
    `${labels.language}: ${input.language}`,
  ].join('\r\n');
  return `mailto:${email}?subject=${encodeURIComponent(labels.subject)}&body=${encodeURIComponent(body)}`;
}
