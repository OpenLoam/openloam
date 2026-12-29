// Click-to-load consent for third-party embeds (LEK 9 kap. 28 §).
// Stored in localStorage (strictly necessary storage, like the cookie choice in
// `cookieConsent.ts`) under its own key, so it works without Google Analytics and
// the embed choice never changes the analytics choice. Consent is per provider
// (YouTube, Vimeo, Google Maps, ...). The model also carries `all` for a future global choice.
//
// The embed rules themselves (what may be embedded at all) live in `videoEmbed.ts`
// (`EMBED_RULES`); this file only decides WHEN an already allowed embed may load.

const STORAGE_KEY = 'embed-consent';
export const EMBED_CONSENT_EVENT = 'embed-consent-changed';

export type EmbedConsent = { all: boolean; providers: string[] };

const EMPTY: EmbedConsent = { all: false, providers: [] };

export function parseEmbedConsent(raw: string | null | undefined): EmbedConsent {
  if (!raw) return EMPTY;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object') return EMPTY;
    const o = v as { all?: unknown; providers?: unknown };
    const providers = Array.isArray(o.providers)
      ? o.providers.filter((x): x is string => typeof x === 'string' && /^[a-z0-9-]{1,40}$/.test(x))
      : [];
    return { all: o.all === true, providers };
  } catch {
    return EMPTY;
  }
}

export function getEmbedConsent(): EmbedConsent {
  try {
    return parseEmbedConsent(localStorage.getItem(STORAGE_KEY));
  } catch {
    return EMPTY;
  }
}

/** True when the visitor has allowed this provider (or all external content) permanently. */
export function isEmbedAllowed(providerId: string, consent: EmbedConsent = getEmbedConsent()): boolean {
  return consent.all || consent.providers.includes(providerId);
}

function save(consent: EmbedConsent) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(consent)); } catch { /* private mode etc. */ }
  window.dispatchEvent(new Event(EMBED_CONSENT_EVENT));
}

/** Remembers the choice "always allow <provider>". */
export function allowEmbedProvider(providerId: string) {
  const c = getEmbedConsent();
  if (c.providers.includes(providerId)) return;
  save({ ...c, providers: [...c.providers, providerId] });
}

/** Withdraws every saved embed choice; listeners put placeholders back on the page. */
export function clearEmbedConsent() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  window.dispatchEvent(new Event(EMBED_CONSENT_EVENT));
}
