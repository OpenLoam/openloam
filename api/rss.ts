import type { VercelRequest, VercelResponse } from './_http.js';
import { createClient } from '@supabase/supabase-js';
import { isSiteLocked } from './_siteLock.js';
import { loadSiteLanguages, postPath } from './_blogPath.js';
import { route } from '../src/lib/routes.js';

const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_ANON_KEY!,
);

const SITE_URL = process.env.VITE_SITE_URL ?? 'https://example.com';
const SITE_NAME = process.env.VITE_SITE_NAME ?? 'My Site';
const FEED_TITLE = `${SITE_NAME} — Blogg`;
const FEED_DESCRIPTION = process.env.VITE_FEED_DESCRIPTION ?? `${SITE_NAME} — Blogg`;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  // Locked mode: no feed.
  if (await isSiteLocked(supabase)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).send('Service unavailable');
  }

  // Demo mode: the demo site must not be indexed.
  if (process.env.VITE_DEMO_MODE === 'true') res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  const { data: posts, error } = await supabase
    .from('blog_posts')
    .select('*') // `*`: `byline` only exists after migration 20261211120000
    .eq('is_published', true)
    .order('published_at', { ascending: false })
    .limit(20);

  if (error) {
    return res.status(500).send('Internal server error');
  }

  const languages = await loadSiteLanguages(supabase);
  const blogUrl = `${SITE_URL}${route('blog', languages.siteDefault)}`;

  const items = (posts ?? []).map((post) => {
    const url = `${SITE_URL}${postPath(post, languages)}`;
    // The guid keeps the first /blogg address whatever the link says: feed readers recognise posts
    // by it, and a changed guid would show every post as new again.
    const guid = `${SITE_URL}/blogg/${post.slug}`;
    const description = post.excerpt
      ? escapeXml(post.excerpt)
      : escapeXml(stripHtml(post.body ?? '').slice(0, 300));
    const pubDate = post.published_at
      ? new Date(post.published_at).toUTCString()
      : new Date().toUTCString();

    return `
    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="false">${guid}</guid>
      <description>${description}</description>
      <pubDate>${pubDate}</pubDate>
      ${typeof post.byline === 'string' && post.byline.trim() ? `<dc:creator>${escapeXml(post.byline.trim())}</dc:creator>` : ''}
      ${post.lang ? `<dc:language>${post.lang}</dc:language>` : ''}
      ${post.cover_image_url ? `<enclosure url="${escapeXml(post.cover_image_url)}" type="image/jpeg" length="0" />` : ''}
    </item>`.trim();
  }).join('\n    ');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:atom="http://www.w3.org/2005/Atom"
  xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${escapeXml(FEED_TITLE)}</title>
    <link>${blogUrl}</link>
    <description>${escapeXml(FEED_DESCRIPTION)}</description>
    <language>${languages.siteDefault}</language>
    <atom:link href="${SITE_URL}/api/rss" rel="self" type="application/rss+xml" />
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    ${items}
  </channel>
</rss>`;

  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
  return res.status(200).send(xml);
}
