/**
 * Mail in the recipient's language. More languages come with the language packs.
 *
 * The texts are data: English is built in (`emailTexts.en.json`), other languages come from the installed
 * packs (`language-packs/<code>/email.json`). `npm run lang:generate` puts both in emailTexts.generated.ts.
 * A text the pack lacks is shown in English.
 *
 * Language choice: the recipient's `profiles.preferred_language` first, otherwise the site's default language
 * (`admin_settings.default_language` via `getSiteConfig().defaultLanguage`), otherwise Swedish. Course mail
 * follows the course's language (`courses.language`). A language that is not installed always gives English.
 *
 * `fill` inserts values as they are: the caller (the templates) runs `escapeHtml` on everything that goes
 * into HTML. Subject lines are plain text.
 */
import { EMAIL_EN, EMAIL_PACKS } from './emailTexts.generated.ts';

/** `en` or the code of an installed pack. */
export type EmailLang = string;
export type EmailCatalog = typeof EMAIL_EN;

const hasKey = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

/** English with the pack's texts on top. */
function overlay<T>(base: T, own: unknown): T {
  if (typeof base === 'string') return (typeof own === 'string' ? own : base) as T;
  const o = (own && typeof own === 'object' ? own : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(base as object).map(([k, v]) => [k, overlay(v, o[k])])) as T;
}

/** The email texts per installed language. */
export const EMAIL_TEXT: Record<EmailLang, EmailCatalog> = {
  en: EMAIL_EN,
  ...Object.fromEntries(Object.entries(EMAIL_PACKS).map(([code, pack]) => [code, overlay(EMAIL_EN, pack.texts)])),
};

/** Replaces `{{name}}` in a single pass, so text inside a value is never scanned again. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => (hasKey(values, key) ? String(values[key]) : whole));
}

/** The code of an installed language from an unknown value; anything else ⇒ null. */
function asLang(value: unknown): EmailLang | null {
  return typeof value === 'string' && hasKey(EMAIL_TEXT, value) ? value : null;
}

/** The value if it is an installed language, otherwise Swedish if installed, otherwise English. */
export function emailLang(value: unknown): EmailLang {
  return asLang(value) ?? asLang('sv') ?? 'en';
}

/** Notices to the admin: Swedish where that pack is installed (as before the packs), otherwise English. */
export function adminMailLang(): EmailLang {
  return emailLang(null);
}

/** The recipient's language first, otherwise the site's default language, otherwise as `emailLang`. */
export function pickLanguage(opts: { preferred?: unknown; siteDefault?: unknown }): EmailLang {
  return asLang(opts.preferred) ?? emailLang(opts.siteDefault);
}

/** Language code for dates and amounts. */
export function emailLocale(lang: EmailLang): string {
  return hasKey(EMAIL_PACKS, lang) ? EMAIL_PACKS[lang].locale : 'en-GB';
}

type ProfileLangDb = {
  from: (table: string) => {
    select: (cols: string) => {
      in: (col: string, values: string[]) => PromiseLike<{ data: unknown; error?: unknown }>;
    };
  };
};

/**
 * Fetches `preferred_language` for several profiles (id → language). An error gives an empty map
 * (the recipients then get the site's default language) and never stops the send.
 */
export async function loadPreferredLanguages(db: unknown, userIds: string[]): Promise<Map<string, EmailLang>> {
  const result = new Map<string, EmailLang>();
  // Leads without an account may have the email address as id; they have no profile.
  const ids = [...new Set(userIds.filter((id) => id && !id.includes('@')))];
  const CHUNK = 150;
  for (let i = 0; i < ids.length; i += CHUNK) {
    try {
      const { data, error } = await (db as ProfileLangDb)
        .from('profiles')
        .select('id, preferred_language')
        .in('id', ids.slice(i, i + CHUNK));
      if (error) { console.error('[emailI18n] could not read preferred_language:', error); continue; }
      for (const row of (data ?? []) as { id: string; preferred_language: string | null }[]) {
        const lang = asLang(row.preferred_language);
        if (lang) result.set(row.id, lang);
      }
    } catch (e) {
      console.error('[emailI18n] could not read preferred_language:', e);
    }
  }
  return result;
}
