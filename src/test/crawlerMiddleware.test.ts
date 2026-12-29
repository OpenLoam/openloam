import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import middleware from '../../middleware';

// Who gets the page with only meta tags (/api/og), and who gets the ordinary page with the text.
const POST = 'https://site.example/sv/blog/my-post';
const visit = (userAgent: string, url = POST) => middleware(new Request(url, { headers: { 'user-agent': userAgent } }));

const GOOGLE = [
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/140.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
];
const PREVIEWS = [
  'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'Twitterbot/1.0',
  'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
  'WhatsApp/2.23.20.0',
  'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  'TelegramBot (like TwitterBot)',
  'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
];

describe('blog posts for crawlers', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset().mockImplementation(async () => new Response('<meta property="og:title" content="My post">', { headers: { 'cache-control': 's-maxage=60' } }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(GOOGLE)('Google gets the ordinary page with the text: %s', async (ua) => {
    expect(await visit(ua)).toBeUndefined(); // undefined = passed on to the app
    expect(await visit(ua, 'https://site.example/en/blog/my-post')).toBeUndefined();
  });

  it('Google is asked to come back later while the site is locked', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 503, headers: { 'cache-control': 'no-store' } }));
    const res = await visit(GOOGLE[0]);
    expect(res?.status).toBe(503);
    expect(res?.headers.get('cache-control')).toBe('no-store');
  });

  it('Google gets the ordinary page if the check fails', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    expect(await visit(GOOGLE[0])).toBeUndefined();
    fetchMock.mockReset().mockResolvedValue(new Response('', { status: 500 }));
    expect(await visit(GOOGLE[0])).toBeUndefined();
  });

  it.each(PREVIEWS)('link previews get the meta tags: %s', async (ua) => {
    const res = await visit(ua);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://site.example/api/og?slug=my-post&lang=sv');
    expect(await res?.text()).toContain('og:title');
    expect(res?.headers.get('content-type')).toContain('text/html');
    expect(res?.headers.get('cache-control')).toBe('s-maxage=60');
  });

  it('visitors get the ordinary page, and so do previews of the list', async () => {
    expect(await visit('Mozilla/5.0 (Macintosh) Chrome/140.0.0.0 Safari/537.36')).toBeUndefined();
    expect(await visit('Twitterbot/1.0', 'https://site.example/sv/blog/')).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
