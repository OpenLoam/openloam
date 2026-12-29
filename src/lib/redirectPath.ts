// Redirects from old addresses (the table `blog_redirects`).
// Pure logic without imports: used by `middleware.ts` (Vercel Edge), the 404 page,
// the blog import and the admin list, so that all normalise in the same way.
// Keep in sync with the CHECK constraints in the migration 20261211130000.

export const MAX_REDIRECT_PATH = 500;

/** Query parameters that WordPress uses for permalinks without pretty addresses. */
const ID_PARAMS = ['p', 'page_id'] as const;

/** Whitespace, control characters, `#` and `\` (checked per character; no control characters in the regex). */
function hasUnsafeChars(value: string): boolean {
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f || ch === '#' || ch === '\\' || /\s/.test(ch)) return true;
  }
  return false;
}

/**
 * Normalises an old address (full URL or path) to the key in `from_path`:
 * - only the path (host and scheme removed), percent-decoded and lowercased,
 * - `/index.php/…` ⇒ `/…`, repeated slashes merged, trailing slash removed,
 * - on the start page only `?p=<id>` or `?page_id=<id>` is kept; other queries are ignored.
 * Gives null when the address cannot be redirected (the start page without an id, unsafe characters, too long).
 */
export function normalizeRedirectPath(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw || raw.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(raw, 'http://placeholder.invalid');
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    path = url.pathname;
  }
  path = path.toLowerCase().replace(/\/{2,}/g, '/');
  if (path === '/index.php' || path.startsWith('/index.php/')) path = path.slice('/index.php'.length) || '/';
  if (path.length > 1) path = path.replace(/\/+$/, '');
  if (!path.startsWith('/')) path = `/${path}`;

  if (path === '/') {
    for (const key of ID_PARAMS) {
      const id = url.searchParams.get(key)?.trim();
      if (id && /^\d{1,12}$/.test(id)) return `/?${key}=${Number(id)}`;
    }
    return null;
  }
  if (hasUnsafeChars(path) || path.length > MAX_REDIRECT_PATH) return null;
  return path;
}

/** The target must be an internal path on the site: never `//`, `/\`, scheme or host. */
export function isSafeRedirectTarget(to: string | null | undefined): to is string {
  if (!to || to.length > MAX_REDIRECT_PATH) return false;
  if (hasUnsafeChars(to)) return false;
  return to === '/' || /^\/[^/\\]/.test(to);
}

/** `/?p=123` from a WordPress post id, or null. */
export function wordpressIdPath(id: string | null | undefined): string | null {
  const v = id?.trim();
  return v && /^\d{1,12}$/.test(v) ? `/?p=${Number(v)}` : null;
}

/**
 * Paths that middleware looks up on the server (301 for search engines). Other old
 * addresses (e.g. `/%postname%/`) are handled by the 404 page in the browser.
 */
export function looksLikeLegacyPath(pathname: string, search: string): boolean {
  if (pathname === '/' || pathname === '/index.php') {
    const params = new URLSearchParams(search);
    return ID_PARAMS.some((k) => /^\d{1,12}$/.test(params.get(k) ?? ''));
  }
  return /^\/(index\.php\/|\d{4}\/|category\/|tag\/|author\/)/i.test(pathname);
}
