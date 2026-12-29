import { siteConfig } from '@/config/site';
// Consent to statistics cookies (Google Analytics). Shared by CookieBanner,
// Analytics and the footer's "Cookie settings". The choice is stored in
// localStorage (necessary storage, requires no consent).

export type CookieConsent = 'accepted' | 'declined';

export const GA_ID = siteConfig.gaId || undefined;

const STORAGE_KEY = 'cookie-consent';
export const CONSENT_ACCEPTED_EVENT = 'cookie-consent-accepted';
export const OPEN_SETTINGS_EVENT = 'cookie-settings-open';

export function getConsent(): CookieConsent | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'accepted' || v === 'declined' ? v : null;
  } catch {
    return null;
  }
}

/** Removes Google Analytics cookies (_ga, _ga_<id>, _gid) at all domain levels. */
export function removeAnalyticsCookies() {
  const names = document.cookie
    .split(';')
    .map(c => c.split('=')[0].trim())
    .filter(n => n === '_ga' || n.startsWith('_ga_') || n === '_gid' || n === '_gat');
  const parts = window.location.hostname.split('.');
  // e.g. www.example.com → ['www.example.com', 'example.com']
  const domains = parts.map((_, i) => parts.slice(i).join('.')).filter(d => d.includes('.'));
  for (const name of names) {
    document.cookie = `${name}=; Max-Age=0; path=/`;
    for (const d of domains) {
      document.cookie = `${name}=; Max-Age=0; path=/; domain=.${d}`;
    }
  }
}

export function setConsent(value: CookieConsent) {
  const previous = getConsent();
  try { localStorage.setItem(STORAGE_KEY, value); } catch { /* private mode or similar */ }

  if (value === 'accepted') {
    window.dispatchEvent(new Event(CONSENT_ACCEPTED_EVENT));
    return;
  }
  // Revoked consent: GA may already be running on the page. Turn it off first —
  // otherwise it manages to write the session cookie (_ga_<id>) back before the reload.
  if (previous === 'accepted') {
    const w = window as unknown as Record<string, unknown> & { gtag?: (...args: unknown[]) => void };
    if (GA_ID) w[`ga-disable-${GA_ID}`] = true;
    w.gtag?.('consent', 'update', { analytics_storage: 'denied' });
    removeAnalyticsCookies();
    window.location.reload();
  }
}

/** Opens the cookie banner again (the footer's "Cookie settings"). */
export function openCookieSettings() {
  window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
}
