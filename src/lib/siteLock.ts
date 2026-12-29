/**
 * Locked mode ("under construction"): when it is on, outsiders see only a
 * temporary start page, and all other addresses are redirected there.
 *
 * Stored as JSON in `admin_settings` under the key `site_lock`. The table is
 * publicly readable — therefore the preview links are stored only as SHA-256
 * hashes of their tokens. The link itself is shown once when it is created.
 *
 * NOTE: This is a curtain in the frontend (+ crawlers/RSS server-side), not
 * access control. Published content can still be read via the Supabase
 * REST API with the anon key by anyone who looks actively.
 */

import { addressLang, pathWithoutLang } from '@/lib/routes';

export const SITE_LOCK_KEY = 'site_lock';
export const PREVIEW_TOKEN_STORAGE_KEY = 'site_preview_token';
export const SITE_LOCK_CACHE_KEY = 'site_lock_cache';

export type PreviewLink = {
  id: string;
  label: string;
  /** SHA-256 (hex) of the token — the token itself is never stored. */
  hash: string;
  createdAt: string;
  /** ISO date, or null = valid until removed. */
  expiresAt: string | null;
};

export type SiteLock = {
  v: 1;
  enabled: boolean;
  /** null = never written by the admin ⇒ the standard text in the visitor's language (`common.siteLock`). */
  title: string | null;
  message: string | null;
  previews: PreviewLink[];
};

export const DEFAULT_SITE_LOCK: SiteLock = {
  v: 1,
  enabled: false,
  title: null,
  message: null,
  previews: [],
};

/** Crash-safe: broken JSON/unknown version ⇒ defaults (unlocked). */
export function parseSiteLock(raw: string | null | undefined): SiteLock {
  if (!raw) return DEFAULT_SITE_LOCK;
  try {
    const p = JSON.parse(raw);
    if (!p || p.v !== 1) return DEFAULT_SITE_LOCK;
    return {
      v: 1,
      enabled: p.enabled === true,
      title: typeof p.title === 'string' ? p.title : DEFAULT_SITE_LOCK.title,
      message: typeof p.message === 'string' ? p.message : DEFAULT_SITE_LOCK.message,
      previews: Array.isArray(p.previews)
        ? p.previews.filter(
            (x: unknown): x is PreviewLink =>
              !!x && typeof (x as PreviewLink).id === 'string' && typeof (x as PreviewLink).hash === 'string',
          )
        : [],
    };
  } catch {
    return DEFAULT_SITE_LOCK;
  }
}

/**
 * Paths that work even when the site is locked: admin/login, the students'
 * app (requires login anyway), unsubscribing from mailings, confirmation of newsletter consent, privacy policy
 * and the preview link itself.
 */
const ALLOWED_PREFIXES = [
  '/admin', '/login', '/glomt-losenord', '/forgot-password', '/nytt-losenord', '/new-password', '/auth/confirm',
  '/app', '/avregistrering', '/unsubscribe', '/bekrafta-prenumeration', '/confirm-subscription',
  '/intyg', '/certificate', // printed on issued certificates
  '/forhandsvisning', '/preview',
];

/** Public pages that are open too, in every language. */
const ALLOWED_PAGES = ['/privacy', '/terms', '/accessibility', '/license'];

export function isPathAllowedWhileLocked(pathname: string): boolean {
  return ALLOWED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'))
    || (addressLang(pathname) !== null && ALLOWED_PAGES.includes(pathWithoutLang(pathname)));
}

export function isPreviewActive(link: PreviewLink, now = Date.now()): boolean {
  return !link.expiresAt || new Date(link.expiresAt).getTime() > now;
}

export async function hashToken(token: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 128 bits of randomness, base64url. */
export function generatePreviewToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Returns the matching, valid preview link for a token — otherwise null. */
export async function findValidPreview(lock: SiteLock, token: string | null): Promise<PreviewLink | null> {
  if (!token) return null;
  const hash = await hashToken(token);
  return lock.previews.find((p) => p.hash === hash && isPreviewActive(p)) ?? null;
}

// ── localStorage helpers (tolerate private mode) ─────────────────────────────
export function readStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* ignore */ }
}
