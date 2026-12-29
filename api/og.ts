import type { VercelRequest, VercelResponse } from './_http.js';
import { createClient } from '@supabase/supabase-js';
import { isSiteLocked } from './_siteLock.js';
import { loadSiteLanguages, postPath } from './_blogPath.js';
import { route } from '../src/lib/routes.js';

const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_ANON_KEY!,
);

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function extractVimeoId(url: string): string | null {
  const m = url.match(/(?:vimeo\.com\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?|player\.vimeo\.com\/video\/)(\d+)/);
  return m?.[1] ?? null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const slug = Array.isArray(req.query.slug) ? req.query.slug[0] : req.query.slug;
  // The language of the address the crawler asked for (middleware.ts).
  const asked = Array.isArray(req.query.lang) ? req.query.lang[0] : req.query.lang;

  // Locked mode: reveal no content to crawlers.
  if (await isSiteLocked(supabase)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(503).send('<!doctype html><html><head><meta name="robots" content="noindex, nofollow"></head><body></body></html>');
  }

  const languages = await loadSiteLanguages(supabase);
  const list = route('blog', asked && languages.offered.includes(asked) ? asked : languages.siteDefault);
  if (!slug) return res.redirect(list);

  const { data: post } = await supabase
    .from('blog_posts')
    .select('*') // `*`: `byline` only exists after migration 20261211120000
    .eq('slug', slug)
    .eq('is_published', true)
    .maybeSingle();

  if (!post) {
    return res.redirect(list);
  }

  const siteUrl  = process.env.VITE_SITE_URL  ?? 'https://example.com';
  const siteName = process.env.VITE_SITE_NAME ?? 'My Site';
  // The post's own address, also when the crawler asked for it in another language.
  const canonicalUrl = `${siteUrl}${postPath(post, languages)}`;
  const description = post.excerpt ?? `${post.title} — ${siteName}`;

  const vimeoId = post.video_url ? extractVimeoId(post.video_url) : null;
  const ogImage =
    post.cover_image_url ??
    (vimeoId ? `https://vumbnail.com/${vimeoId}.jpg` : null) ??
    (process.env.VITE_OG_IMAGE_URL?.trim() || `${siteUrl}/og-default.png`); // the neutral image, as in src/lib/htmlMeta.ts

  // Escape everything inserted into HTML. canonicalUrl and ogImage are partly
  // built from DB fields (post.slug, cover_image_url) and must be escaped in attributes.
  const safeCanonical = escapeHtml(canonicalUrl);
  const safeImage = escapeHtml(ogImage);
  // HTML escaping is not enough for the JS context in <script>: JSON-encode the string
  // and neutralise any </script> breakout.
  const jsCanonical = JSON.stringify(canonicalUrl).replace(/</g, '\\u003c');

  const html = `<!DOCTYPE html>
<html lang="${escapeHtml(post.lang ?? languages.siteDefault)}">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(post.title)} — ${escapeHtml(siteName)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${safeCanonical}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${escapeHtml(post.title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${safeCanonical}">
  <meta property="og:image" content="${safeImage}">
  <meta property="og:site_name" content="${escapeHtml(siteName)}">
  ${post.published_at ? `<meta property="article:published_time" content="${escapeHtml(String(post.published_at))}">` : ''}
  ${typeof post.byline === 'string' && post.byline.trim() ? `<meta name="author" content="${escapeHtml(post.byline.trim())}">` : ''}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(post.title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${safeImage}">
  <meta http-equiv="refresh" content="0;url=${safeCanonical}">
  <script>window.location.href = ${jsCanonical};</script>
</head>
<body>
  <p><a href="${safeCanonical}">${escapeHtml(post.title)}</a></p>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Demo mode: the demo site must not be indexed.
  if (process.env.VITE_DEMO_MODE === 'true') res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(html);
}
