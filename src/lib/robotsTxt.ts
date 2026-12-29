// robots.txt, written at build time by a small plugin in vite.config.ts. It is a static file and
// not a function: search engines stop crawling a site whose robots.txt answers with a server error.
import type { HtmlMetaEnv } from './htmlMeta';

/**
 * Everything may be crawled; what must not be indexed says so itself (`noindex`), which only works if the
 * page can be read. The sitemap line needs the full address, so it is left out without VITE_SITE_URL, and
 * in demo mode, where there is no sitemap.
 */
export function buildRobotsTxt(env: HtmlMetaEnv): string {
  const url = (env.VITE_SITE_URL ?? '').trim().replace(/\/+$/, '');
  const demo = (env.VITE_DEMO_MODE ?? '').trim() === 'true';
  const sitemap = /^https?:\/\/[^\s/]+[^\s]*$/.test(url) && !demo ? `\nSitemap: ${url}/sitemap.xml\n` : '';
  return `User-agent: *\nAllow: /\n${sitemap}`;
}
