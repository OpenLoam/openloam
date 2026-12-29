// Vercel Edge Middleware — intercepts social crawler requests for blog posts
// and transparently serves server-rendered OG meta tags from /api/og,
// keeping the URL as /<language>/blog/:slug. Regular visitors pass through to the SPA.
//
// Also: 301 from the addresses without a language that the site had before (`/kurser/x` ⇒ `/sv/courses/x`).
//
// Also: 301 from old WordPress addresses (`/?p=123`, `/2019/05/slug/`, …) found
// in `blog_redirects`. Only internal targets, never while the site
// is locked, and any error passes through to the SPA (whose 404 page retries).
import { addressLang, currentPath } from './src/lib/routes.js';
import { isSafeRedirectTarget, looksLikeLegacyPath, normalizeRedirectPath } from './src/lib/redirectPath.js';

// Googlebot is not in the list: it runs JavaScript, so it gets the same page as visitors, with the whole
// text. The /api/og page has only meta tags. It is asked only whether the site is locked.
const GOOGLEBOT = /Googlebot/i;
const CRAWLERS =
  /facebookexternalhit|Twitterbot|LinkedInBot|WhatsApp|Slackbot|TelegramBot|Discordbot|baiduspider|DuckDuckBot|iframely/i;

type Env = { supabaseUrl?: string; anonKey?: string };

function readEnv(): Env {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  return { supabaseUrl: env.VITE_SUPABASE_URL, anonKey: env.VITE_SUPABASE_ANON_KEY };
}

/** 301 response for an old address, or undefined (let through). */
export async function legacyRedirect(
  request: Request,
  env: Env = readEnv(),
  fetchFn: typeof fetch = fetch,
): Promise<Response | undefined> {
  const url = new URL(request.url);
  if (!looksLikeLegacyPath(url.pathname, url.search)) return undefined;
  const from = normalizeRedirectPath(`${url.pathname}${url.search}`);
  if (!from || !env.supabaseUrl || !env.anonKey) return undefined;
  const headers = { apikey: env.anonKey, Authorization: `Bearer ${env.anonKey}`, Accept: 'application/json' };
  const base = env.supabaseUrl.replace(/\/+$/, '');
  try {
    const [lockRes, redirRes] = await Promise.all([
      fetchFn(`${base}/rest/v1/admin_settings?select=value&key=eq.site_lock`, { headers }),
      fetchFn(`${base}/rest/v1/blog_redirects?select=to_path&from_path=eq.${encodeURIComponent(from)}&limit=1`, { headers }),
    ]);
    if (!lockRes.ok || !redirRes.ok) return undefined;
    const lockRows = (await lockRes.json()) as { value?: string }[];
    try {
      const lock = lockRows[0]?.value ? JSON.parse(lockRows[0].value) : null;
      if (lock?.v === 1 && lock.enabled === true) return undefined; // locked mode: nothing is revealed
    } catch {
      // broken value = not locked (same as api/_siteLock.ts)
    }
    const rows = (await redirRes.json()) as { to_path?: string }[];
    const to = rows[0]?.to_path;
    if (!isSafeRedirectTarget(to)) return undefined;
    return new Response(null, {
      status: 301,
      headers: { location: new URL(currentPath(to), url.origin).toString(), 'cache-control': 's-maxage=3600' },
    });
  } catch {
    return undefined;
  }
}

export default async function middleware(request: Request): Promise<Response | undefined> {
  const ua = request.headers.get('user-agent') ?? '';
  const { pathname, search, origin } = new URL(request.url);

  // An old address: the query string (coupon, preview, payment …) goes along.
  const current = currentPath(pathname);
  if (current !== pathname) {
    return new Response(null, {
      status: 301,
      // Not for ever: the target changes if the language is uninstalled.
      headers: { location: `${origin}${current}${search}`, 'cache-control': 'public, max-age=3600' },
    });
  }

  // Only intercept /<language>/blog/:slug (not the listing)
  const match = addressLang(pathname) ? pathname.match(/^\/([^/]+)\/blog\/([^/]+)\/?$/i) : null;
  if (!match) return legacyRedirect(request);
  const google = GOOGLEBOT.test(ua);
  if (google || CRAWLERS.test(ua)) {
    const [, lang, slug] = match;
    const apiUrl = new URL(`/api/og?slug=${encodeURIComponent(slug)}&lang=${lang.toLowerCase()}`, origin);
    let upstream: Response;
    try {
      upstream = await fetch(apiUrl);
    } catch (e) {
      if (google) return undefined;
      throw e;
    }
    // Locked site ⇒ 503 = "come back later". The app's temporary page says noindex, which would take
    // the posts out of Google.
    if (google && upstream.status !== 503) return undefined;
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        // /api/og sets no-store when the site is locked; respect that.
        'cache-control': upstream.headers.get('cache-control') ?? 's-maxage=3600, stale-while-revalidate=86400',
      },
    });
  }

  return undefined; // pass through to SPA
}

export const config = {
  matcher: [
    '/:lang/blog/:slug',
    // Old addresses without a language: every word in OLD_ADDRESS_PARTS (src/lib/routes.ts). Written out, since
    // Vercel reads this list without running the file; src/test/addressRedirects.test.ts compares them.
    '/om/:path*', '/about/:path*',
    '/gemenskap/:path*', '/community/:path*',
    '/tjanster/:path*', '/services/:path*',
    '/blogg/:path*', '/blog/:path*',
    '/kurser/:path*', '/courses/:path*',
    '/utbildare/:path*', '/instructors/:path*',
    '/kontakt/:path*', '/contact/:path*',
    '/integritet/:path*', '/privacy/:path*',
    '/villkor/:path*', '/terms/:path*',
    '/tillganglighet/:path*', '/accessibility/:path*',
    '/licens/:path*', '/license/:path*',
    '/sida/:path*', '/page/:path*',
    '/kampanj/:path*', '/campaign/:path*',
    // Old WordPress addresses; see looksLikeLegacyPath.
    '/',
    '/index.php',
    '/index.php/:path*',
    '/category/:path*',
    '/tag/:path*',
    '/author/:path*',
    '/:year(\\d{4})/:path*',
  ],
};
