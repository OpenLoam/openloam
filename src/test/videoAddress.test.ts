import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mayBePaidMaterial, parseVideoAddress, videoAddress } from '@/lib/videoAddress';
import { embedProviderFor, headerVideoSrc, toEmbedUrl, vimeoPageUrl } from '@/lib/videoEmbed';

// Which films an AI may put in a draft: the same rule in the edge function, on the site and in the database.
const GUID = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
const YOUTUBE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const VIMEO = 'https://vimeo.com/123456789';
const PRIVATE = `${VIMEO}/0a1b2c3d4e`;
const BUNNY = `https://player.mediadelivery.net/embed/12345/${GUID}`;

const ACCEPTED: [string, string][] = [
  [YOUTUBE, YOUTUBE], ['https://youtu.be/dQw4w9WgXcQ?si=abc&t=30', YOUTUBE], ['https://youtube.com/watch?list=PL1&v=dQw4w9WgXcQ&autoplay=1#x', YOUTUBE],
  ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', YOUTUBE], ['https://www.youtube.com/shorts/dQw4w9WgXcQ', YOUTUBE], ['https://www.youtube.com/live/dQw4w9WgXcQ', YOUTUBE],
  ['https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1', YOUTUBE], ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', YOUTUBE], [`  ${YOUTUBE} `, YOUTUBE],
  [VIMEO, VIMEO], ['https://www.vimeo.com/123456789?share=copy', VIMEO], ['https://vimeo.com/channels/staff/123456789', VIMEO], ['https://vimeo.com/groups/a/videos/123456789', VIMEO],
  ['https://player.vimeo.com/video/123456789?autoplay=1', VIMEO],
  [PRIVATE, PRIVATE], [`${PRIVATE}?share=copy`, PRIVATE], [`${VIMEO}?h=0a1b2c3d4e`, PRIVATE], ['https://player.vimeo.com/video/123456789?h=0a1b2c3d4e&badge=0', PRIVATE],
  [BUNNY, BUNNY], [`https://iframe.mediadelivery.net/play/12345/${GUID}?autoplay=true&token=x`, BUNNY], [`https://video.bunnycdn.com/play/12345/${GUID.toUpperCase()}`, BUNNY],
];
const REFUSED: unknown[] = [
  null, undefined, 5, {}, [YOUTUBE], '', ' ', 'youtube', 'www.youtube.com/watch?v=dQw4w9WgXcQ', '//youtu.be/dQw4w9WgXcQ', 'http://youtu.be/dQw4w9WgXcQ',
  `<iframe src="${BUNNY}"></iframe>`, `${YOUTUBE}"onload="x`, 'javascript:alert(1)//youtube.com/embed/dQw4w9WgXcQ', 'data:text/html,https://youtu.be/dQw4w9WgXcQ',
  'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ', 'https://evil.test/watch?v=dQw4w9WgXcQ', 'https://evil.test/?u=https://vimeo.com/123456789', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://youtube.com@evil.test/watch?v=dQw4w9WgXcQ', 'https://user:pw@www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com:443/watch?v=dQw4w9WgXcQ',
  'https://evil.test\\@www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com./watch?v=dQw4w9WgXcQ', 'https://www.you\ntube.com/watch?v=dQw4w9WgXcQ', 'https:/www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=aaaaaaaaaaa', 'https://www.youtube.com/watch?v=dQw4w9WgXc%22', 'https://www.youtube.com/redirect?q=https://evil.test&v=dQw4w9WgXcQ',
  'https://www.youtube.com/embed/videoseries?list=PL1', 'https://www.youtube.com/embed/live_stream?channel=x', 'https://www.youtube.com/@channel', 'https://www.youtube.com/playlist?list=PL1',
  'https://vimeo.com/', 'https://vimeo.com/user1', 'https://vimeo.com/0123', `${VIMEO}/settings`, `${VIMEO}/0a1b2c3d4e/x`, `${VIMEO}?h=nope`, `${PRIVATE}?h=ffffffffff`, 'https://player.vimeo.com/external/123456789.hd.mp4',
  'https://player.mediadelivery.net/embed/12345', `https://player.mediadelivery.net/embed/x/${GUID}`, 'https://player.mediadelivery.net/embed/12345/------------------------------------', `https://vz-1.b-cdn.net/${GUID}/play_720p.mp4`,
  'https://example.com/film.mp4', `${YOUTUBE}&x=${'x'.repeat(500)}`,
];

describe('film addresses in AI drafts', () => {
  it('the edge function has the same file', () => {
    expect(readFileSync('supabase/functions/_shared/videoAddress.ts', 'utf8')).toBe(readFileSync('src/lib/videoAddress.ts', 'utf8'));
  });

  it.each(ACCEPTED)('%s is built again as %s', (input, stored) => {
    const film = parseVideoAddress(input)!;
    expect(videoAddress(film)).toBe(stored);
    expect(parseVideoAddress(stored)).toEqual(film);
  });

  it.each(REFUSED.map((x) => [x]))('refuses %s', (input) => {
    expect(parseVideoAddress(input)).toBeNull();
  });

  // The latest migrations that define save_mcp_draft and save_mcp_proposal.
  it.each(['20261227100000_mcp_draft_films', '20261229120000_mcp_proposals'])('the database accepts what is built, and nothing that is refused (%s)', (migration) => {
    const sql = readFileSync(`supabase/migrations/${migration}.sql`, 'utf8');
    const [, declared] = sql.match(/v_film CONSTANT text := ([\s\S]*?);\n/)!;
    const pattern = new RegExp([...declared.matchAll(/'([^']*)'/g)].map((m) => m[1]).join(''));
    for (const [, stored] of ACCEPTED) expect(pattern.test(stored), stored).toBe(true);
    for (const bad of REFUSED) if (typeof bad === 'string') expect(pattern.test(bad), bad).toBe(false);
  });

  it('the site plays every one of them: right service, no other parameters than its own', () => {
    expect(toEmbedUrl(YOUTUBE)).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(toEmbedUrl(VIMEO)).toBe('https://player.vimeo.com/video/123456789?dnt=1');
    expect(toEmbedUrl(PRIVATE)).toBe('https://player.vimeo.com/video/123456789?h=0a1b2c3d4e&dnt=1');
    expect(toEmbedUrl(BUNNY)).toBe(`${BUNNY}?autoplay=false&preload=false`);
    for (const [input, stored] of ACCEPTED) {
      const { service } = parseVideoAddress(stored)!;
      for (const src of [toEmbedUrl(stored), headerVideoSrc(stored, 'ffffff'), toEmbedUrl(input)]) expect(embedProviderFor(src)?.id, input).toBe(service);
    }
  });

  it('warns for Bunny and private Vimeo links', () => {
    expect([YOUTUBE, VIMEO, PRIVATE, BUNNY].map((a) => mayBePaidMaterial(parseVideoAddress(a)!))).toEqual([false, false, true, true]);
  });
});

describe('private Vimeo links that a person adds', () => {
  it.each([PRIVATE, `${PRIVATE}?share=copy`, `${VIMEO}?h=0a1b2c3d4e`, `http://vimeo.com/123456789/0a1b2c3d4e`, 'vimeo.com/123456789/0a1b2c3d4e'])('%s keeps its code', (address) => {
    expect(toEmbedUrl(address)).toBe('https://player.vimeo.com/video/123456789?h=0a1b2c3d4e&dnt=1');
    expect(vimeoPageUrl(address)).toBe(PRIVATE);
    expect(headerVideoSrc(address, 'ffffff')).toBe('https://player.vimeo.com/video/123456789?h=0a1b2c3d4e&color=ffffff&title=0&byline=0&portrait=0&dnt=1');
  });

  it('also from pasted embed code', () => {
    const code = '<iframe src="https://player.vimeo.com/video/123456789?badge=0&amp;h=0a1b2c3d4e"></iframe>';
    expect(headerVideoSrc(code, 'ffffff')).toContain('/123456789?h=0a1b2c3d4e&');
  });

  it('other words after the number are not a code', () => {
    expect(toEmbedUrl(`${VIMEO}/settings`)).toBe('https://player.vimeo.com/video/123456789?dnt=1');
    expect(toEmbedUrl(`${VIMEO}/deadbeefx`)).toBe('https://player.vimeo.com/video/123456789?dnt=1');
  });
});

describe('the film at the top of a post', () => {
  it('takes the three services, and nothing else', () => {
    expect(headerVideoSrc(YOUTUBE, 'ffffff')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(headerVideoSrc(VIMEO, '8b7355')).toBe('https://player.vimeo.com/video/123456789?color=8b7355&title=0&byline=0&portrait=0&dnt=1');
    expect(headerVideoSrc(BUNNY, 'ffffff')).toBe(`${BUNNY}?autoplay=false&preload=false`);
    for (const bad of [null, '', 'https://example.com/film.mp4', 'https://evil.test/youtube.com/embed/x', 'http://evil.test/?youtube-nocookie.com/embed/x']) expect(headerVideoSrc(bad, 'ffffff')).toBeNull();
  });
});
