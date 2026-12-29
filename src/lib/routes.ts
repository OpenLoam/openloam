// Also imported by api/*.ts and middleware.ts, which run in Node and at Vercel's edge: relative runtime imports with `.js`, no `@/`.
import { INSTALLED_CODES, addressCode, contentLang, type AppLanguage as Language, type ContentLang } from './languages.js';

/**
 * Public pages: the address is `/<language code>/<word>`, with the same English word in every language.
 * `oldSv` is the word the Swedish address had before, without a code. Old addresses always keep redirecting
 * (`currentPath`): sent emails, search results and links in the site's own texts use them. Never remove one.
 */
const PUBLIC_PAGES: Record<string, { word: string; oldSv: string }> = {
  about:         { word: 'about',         oldSv: 'om' },
  community:     { word: 'community',     oldSv: 'gemenskap' },
  services:      { word: 'services',      oldSv: 'tjanster' },
  blog:          { word: 'blog',          oldSv: 'blogg' },
  courses:       { word: 'courses',       oldSv: 'kurser' },
  instructors:   { word: 'instructors',   oldSv: 'utbildare' },
  contact:       { word: 'contact',       oldSv: 'kontakt' },
  privacy:       { word: 'privacy',       oldSv: 'integritet' },
  terms:         { word: 'terms',         oldSv: 'villkor' },
  accessibility: { word: 'accessibility', oldSv: 'tillganglighet' },
  license:       { word: 'license',       oldSv: 'licens' },
  // Addresses are built by blockPagePath/campaignPath (src/lib/blocks/paths.ts).
  page:          { word: 'page',          oldSv: 'sida' },
  campaign:      { word: 'campaign',      oldSv: 'kampanj' },
};

/**
 * Pages without a language code. Emails, Supabase Auth and issued certificates link to them with a fixed path,
 * or they follow the visitor's own language. Languages other than Swedish use the English ones.
 */
const NEUTRAL_PAGES: Record<string, Record<ContentLang, string>> = {
  login:           { sv: '/login',            en: '/login' },
  signup:          { sv: '/signup',           en: '/signup' },
  unsubscribe:     { sv: '/avregistrering',   en: '/unsubscribe' },
  confirmNewsletter: { sv: '/bekrafta-prenumeration', en: '/confirm-subscription' },
  certificate:     { sv: '/intyg',            en: '/certificate' },
  forgotPassword:  { sv: '/glomt-losenord',   en: '/forgot-password' },
  newPassword:     { sv: '/nytt-losenord',    en: '/new-password' },
  app:             { sv: '/app',              en: '/app' },
  appCourse:       { sv: '/app/kurs',         en: '/app/course' },
  appLesson:       { sv: '/app/lektion',      en: '/app/lesson' },
  appProfile:      { sv: '/app/profil',       en: '/app/profile' },
  admin:           { sv: '/admin',            en: '/admin' },
};

/** The address of a page; `home` ⇒ `/<language>`. */
export function route(name: string, lang: Language, param?: string): string {
  const home = `/${addressCode(lang)}`;
  const base = PUBLIC_PAGES[name] ? `${home}/${PUBLIC_PAGES[name].word}` : NEUTRAL_PAGES[name]?.[contentLang(lang)] ?? home;
  return param ? `${base}/${param}` : base;
}

const PUBLIC_WORDS: readonly string[] = Object.values(PUBLIC_PAGES).map((p) => p.word);

/** First part of the old addresses without a language code. Also read by the FOUC script in index.html, via htmlMeta.ts. */
export const OLD_ADDRESS_PARTS: Readonly<Record<ContentLang, readonly string[]>> = {
  sv: Object.values(PUBLIC_PAGES).map((p) => p.oldSv),
  en: PUBLIC_WORDS,
};

const firstPart = (path: string) => (path.split('/')[1] ?? '').toLowerCase();

/** The new address for one without a language code: `/kurser/x` ⇒ `/sv/courses/x`, `/courses/x` ⇒ `/en/courses/x`. Any other path ⇒ null. */
function fromOldPath(pathname: string): string | null {
  const part = firstPart(pathname);
  const old = Object.values(PUBLIC_PAGES).find((p) => p.oldSv === part);
  const word = old?.word ?? (PUBLIC_WORDS.includes(part) ? part : null);
  if (!word) return null;
  return `/${old ? addressCode('sv') : 'en'}/${word}${pathname.slice(part.length + 1).replace(/\/+$/, '')}`;
}

/** An internal link or path as it is written today; `?` and `#` are kept. Only old addresses are changed. */
export function currentPath(href: string): string {
  const [, path, rest] = /^([^?#]*)(.*)$/s.exec(href)!;
  const now = path.startsWith('/') ? fromOldPath(path) : null;
  return now ? now + rest : href;
}

/** The language an address belongs to, also an old one: `/sv/about` and `/om` ⇒ `sv`; `/`, `/app/…`, `/login` ⇒ null. */
export function addressLang(pathname: string): Language | null {
  const part = firstPart(currentPath(pathname));
  return INSTALLED_CODES.includes(part) ? part : null;
}

/** The address without its language, the same for a page in every language: `/sv/about`, `/en/about` and `/om` ⇒ `/about`. */
export function pathWithoutLang(pathname: string): string {
  const path = currentPath(pathname);
  return addressLang(path) ? path.replace(/^\/[^/]+/, '') || '/' : path;
}

/** The same page in another language; an address without a language is not changed. */
export function inLanguage(pathname: string, lang: Language): string {
  if (!addressLang(pathname)) return pathname;
  const rest = pathWithoutLang(pathname);
  return `/${addressCode(lang)}${rest === '/' ? '' : rest}`;
}

/** An address in a language that is not installed (any more): `/fr/about` ⇒ the part after the language. Otherwise null. */
export function uninstalledLanguagePath(pathname: string): string | null {
  const m = /^\/([a-z]{2,3})(\/([^/]+).*)?\/?$/i.exec(pathname);
  if (!m || INSTALLED_CODES.includes(m[1].toLowerCase()) || !PUBLIC_WORDS.includes((m[3] ?? '').toLowerCase())) return null;
  return m[2];
}

/**
 * The language to use in the address of a text written in `lang` (a course, a post, an instructor's page): its own if the
 * site offers it, otherwise the site's default language. Addresses in a language that is not offered redirect.
 */
export function offeredAddressLang(lang: Language, offered: readonly Language[], siteDefault: string | null | undefined): Language {
  if (offered.includes(lang)) return lang;
  return offered.find((l) => l === siteDefault) ?? offered.find((l) => l === 'en') ?? offered[0] ?? 'en';
}
