// Fills placeholders ({{NAME}}) in index.html at build/dev with values from
// VITE_* environment variables. Run by a small Vite plugin in vite.config.ts.
// Kept free of import.meta.env (env is passed in) so that it can be tested, and
// the defaults mirror src/config/site.ts.
//
// Vite's own %VITE_X% replacement leaves undefined variables untouched, so
// hence placeholders of our own with default values: the build always gives a valid
// index.html, even without any .env.

import { FALLBACK_LANGUAGE, INSTALLED_CODES } from './languages';
import { OLD_ADDRESS_PARTS } from './routes';

export type HtmlMetaEnv = Record<string, string | undefined>;

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** `VITE_DEFAULT_LANGUAGE` ⇒ the code of an installed language (also `sv-SE`); anything else ⇒ English. */
export function htmlLang(value: string | undefined): string {
  const base = (value ?? '').trim().toLowerCase().split(/[-_]/)[0];
  return INSTALLED_CODES.includes(base) ? base : FALLBACK_LANGUAGE;
}

export function buildHtmlMetaValues(env: HtmlMetaEnv): Record<string, string> {
  const get = (key: string): string => (env[key] ?? '').trim();
  const name = get('VITE_SITE_NAME') || 'My Coaching Platform';
  const url = (get('VITE_SITE_URL') || 'https://example.com').replace(/\/+$/, '');
  const owner = get('VITE_OWNER_NAME') || 'Your Name';
  const tagline = get('VITE_SITE_TAGLINE');
  return {
    SITE_NAME: name,
    SITE_URL: url,
    OWNER_NAME: owner,
    // Without a slogan the site name is used, so that the description is never empty.
    SITE_DESCRIPTION: tagline || name,
    // Neutral defaults in public/; each installation sets its own image and icon.
    OG_IMAGE_URL: get('VITE_OG_IMAGE_URL') || `${url}/og-default.png`,
    FAVICON_URL: get('VITE_FAVICON_URL') || '/favicon.svg',
    // <html lang> for clients without JS (crawlers, link previews).
    // Only installed languages are let through; the FOUC script and i18next take over in the browser.
    // Installed codes for the FOUC script's language choice.
    INSTALLED_LANGUAGES: INSTALLED_CODES.join(','),
    // Old addresses without a language code, also for the FOUC script.
    SWEDISH_ADDRESSES: OLD_ADDRESS_PARTS.sv.join(','),
    ENGLISH_ADDRESSES: OLD_ADDRESS_PARTS.en.join(','),
    HTML_LANG: htmlLang(get('VITE_DEFAULT_LANGUAGE')),
  };
}

const NOINDEX_META = '<meta name="robots" content="noindex, nofollow" />';

export function applyHtmlMeta(html: string, env: HtmlMetaEnv): string {
  const values = buildHtmlMetaValues(env);
  const filled = html.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) =>
    key in values ? escapeHtmlAttr(values[key]) : match,
  );
  // Demo mode: the site must never be indexed. Without VITE_DEMO_MODE=true untouched.
  if ((env.VITE_DEMO_MODE ?? '').trim() === 'true' && !filled.includes('name="robots"')) {
    return filled.replace('</head>', `    ${NOINDEX_META}\n  </head>`);
  }
  return filled;
}
