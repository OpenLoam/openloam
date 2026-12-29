import { describe, expect, it } from 'vitest';
import { bunnyEmbedUrl, EMBED_SANDBOX, embedProviderFor, embedSandboxFor, privacyEmbedSrc, extractVimeoId, isTrustedEmbedSrc, safeHttpUrl, toEmbedUrl, toIframeSrc } from './videoEmbed';

const GUID = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
const EMBED = `https://player.mediadelivery.net/embed/12345/${GUID}?autoplay=false&preload=false`;

describe('bunnyEmbedUrl', () => {
  it('takes embed and play links', () => {
    expect(bunnyEmbedUrl(`https://player.mediadelivery.net/embed/12345/${GUID}`)).toBe(EMBED);
    expect(bunnyEmbedUrl(`https://player.mediadelivery.net/play/12345/${GUID}`)).toBe(EMBED);
    expect(bunnyEmbedUrl(`https://video.bunnycdn.com/play/12345/${GUID}`)).toBe(EMBED);
  });

  it('keeps the old player host', () => {
    expect(bunnyEmbedUrl(`https://iframe.mediadelivery.net/embed/12345/${GUID}`))
      .toBe(`https://iframe.mediadelivery.net/embed/12345/${GUID}?autoplay=false&preload=false`);
  });

  it('reads pasted iframe code and turns off autoplay', () => {
    const code = `<iframe src="https://iframe.mediadelivery.net/embed/12345/${GUID}?autoplay=true&amp;loop=false&amp;preload=true" allowfullscreen></iframe>`;
    const url = new URL(bunnyEmbedUrl(code)!);
    expect(url.searchParams.get('autoplay')).toBe('false');
    expect(url.searchParams.get('preload')).toBe('false');
    expect(url.searchParams.get('loop')).toBe('false');
  });

  it('keeps token and start time', () => {
    const url = new URL(bunnyEmbedUrl(`https://player.mediadelivery.net/embed/12345/${GUID}?token=abc&expires=99&t=30s`)!);
    expect(url.searchParams.get('token')).toBe('abc');
    expect(url.searchParams.get('expires')).toBe('99');
    expect(url.searchParams.get('t')).toBe('30s');
  });

  it('rejects other hosts and broken paths', () => {
    expect(bunnyEmbedUrl(`https://evil.example/embed/12345/${GUID}`)).toBeNull();
    expect(bunnyEmbedUrl(`https://player.mediadelivery.net.evil.example/embed/12345/${GUID}`)).toBeNull();
    expect(bunnyEmbedUrl('https://player.mediadelivery.net/embed/12345')).toBeNull();
    expect(bunnyEmbedUrl('https://vimeo.com/123456789')).toBeNull();
    expect(bunnyEmbedUrl('inte en länk')).toBeNull();
  });
});

describe('toEmbedUrl', () => {
  it('recognizes YouTube', () => {
    const embed = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
    expect(toEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(embed);
    expect(toEmbedUrl('https://www.youtube.com/watch?list=abc&v=dQw4w9WgXcQ')).toBe(embed);
    expect(toEmbedUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(embed);
    expect(toEmbedUrl(embed)).toBe(embed);
  });

  it('recognizes Vimeo and keeps the player link\'s parameters', () => {
    expect(toEmbedUrl('https://vimeo.com/123456789')).toBe('https://player.vimeo.com/video/123456789?dnt=1');
    expect(toEmbedUrl('https://vimeo.com/channels/foo/123456789')).toBe('https://player.vimeo.com/video/123456789?dnt=1');
    expect(toEmbedUrl('https://player.vimeo.com/video/123456789?h=abc')).toBe('https://player.vimeo.com/video/123456789?h=abc&dnt=1');
  });

  it('recognizes Bunny', () => {
    expect(toEmbedUrl(`https://player.mediadelivery.net/embed/12345/${GUID}`)).toBe(EMBED);
  });

  it('gives null for direct video files and empty values', () => {
    expect(toEmbedUrl('https://example.com/film.mp4')).toBeNull();
    expect(toEmbedUrl('')).toBeNull();
    expect(toEmbedUrl(null)).toBeNull();
  });
});

describe('toIframeSrc', () => {
  it('passes unknown URLs on and takes src from iframe code', () => {
    expect(toIframeSrc(' https://example.com/embed/1 ')).toBe('https://example.com/embed/1');
    expect(toIframeSrc('<iframe src="https://example.com/embed/1"></iframe>')).toBe('https://example.com/embed/1');
    expect(toIframeSrc('   ')).toBeNull();
  });
});

describe('extractVimeoId', () => {
  it('finds the id and ignores other links', () => {
    expect(extractVimeoId('https://player.vimeo.com/video/123456789')).toBe('123456789');
    expect(extractVimeoId('https://example.com/123')).toBeNull();
  });
});

describe('http(s) requirement', () => {
  it('rejects other protocols', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
    expect(safeHttpUrl(' https://x.se/a ')).toBe('https://x.se/a');
    expect(toIframeSrc('javascript:alert(1)')).toBeNull();
    expect(toIframeSrc('<iframe src="javascript:alert(1)"></iframe>')).toBeNull();
    expect(toEmbedUrl('javascript:alert(1)//youtube.com/embed/x')).toBeNull();
  });
  it('recognizes trusted player hosts', () => {
    expect(isTrustedEmbedSrc('https://www.youtube.com/embed/abc')).toBe(true);
    expect(isTrustedEmbedSrc('http://www.youtube.com/embed/abc')).toBe(false);
    expect(isTrustedEmbedSrc('https://evil.example/')).toBe(false);
    expect(isTrustedEmbedSrc('https://youtube-nocookie.com/embed/abc')).toBe(true);
    expect(isTrustedEmbedSrc('https://www.youtube-nocookie.com/embed/abc')).toBe(true);
  });
});

describe('protocol-relative src', () => {
  it('is normalized to https', () => {
    expect(toEmbedUrl('//www.youtube.com/embed/abc')).toBe('https://www.youtube-nocookie.com/embed/abc');
    expect(toEmbedUrl('//player.vimeo.com/video/123')).toBe('https://player.vimeo.com/video/123?dnt=1');
    expect(toIframeSrc('<iframe src="//player.vimeo.com/video/123"></iframe>')).toBe('https://player.vimeo.com/video/123?dnt=1');
    expect(isTrustedEmbedSrc('//www.youtube.com/embed/abc')).toBe(true);
  });
});

describe('isTrustedEmbedSrc: services beyond video', () => {
  const ok = [
    'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC',
    'https://open.spotify.com/embed/episode/abc?utm_source=generator',
    'https://cal.com/anna/30min?embed=true',
    'https://calendly.com/anna/30min?hide_gdpr_banner=1',
    'https://www.google.com/maps/embed?pb=!1m18!1m12',
    'https://www.google.com/maps/embed/v1/place?key=x&q=Stockholm',
    'https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F1',
    'https://embed.podcasts.apple.com/se/podcast/x/id123',
    'https://zeeg.me/anna/moete',
    '//cal.com/anna/30min',
  ];
  const bad = [
    // similar hosts
    'https://open.spotify.com.evil.com/embed/track/1',
    'https://evilopen.spotify.com/embed/track/1',
    'https://evilcal.com/anna',
    'https://cal.com.evil.com/anna',
    'https://app.cal.com/anna',
    'https://notcalendly.com/anna',
    'https://calendly.com.evil.com/anna',
    'https://google.com/maps/embed?pb=1',
    'https://maps.google.com/maps/embed?pb=1',
    'https://www.google.com.evil.com/maps/embed',
    'https://soundcloud.com/player',
    'https://w.soundcloud.com.evil.com/player',
    'https://podcasts.apple.com/se/podcast/x/id123',
    'https://embed.podcasts.apple.com.evil.com/x',
    'https://zeeg.me.evil.com/anna',
    'https://www.zeeg.me/anna',
    'https://evil.com/?https://cal.com/',
    'https://user:pw@cal.com/anna',
    'https://cal.com:8443/anna',
    // wrong path
    'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
    'https://open.spotify.com/embedded/x',
    'https://open.spotify.com/',
    'https://www.google.com/search?q=x',
    'https://www.google.com/maps?q=x',
    'https://www.google.com/maps/embedx',
    'https://www.google.com/maps/embed/../search',
    'https://w.soundcloud.com/playlist',
    'https://w.soundcloud.com/playerx',
    // http and other protocols
    'http://open.spotify.com/embed/track/1',
    'http://cal.com/anna',
    'http://calendly.com/anna',
    'http://www.google.com/maps/embed?pb=1',
    'http://w.soundcloud.com/player',
    'http://embed.podcasts.apple.com/x',
    'http://zeeg.me/anna',
    'javascript:alert(1)//cal.com',
  ];
  it.each(ok)('allows %s', (src) => expect(isTrustedEmbedSrc(src)).toBe(true));
  it.each(bad)('refuses %s', (src) => expect(isTrustedEmbedSrc(src)).toBe(false));

  it('sandbox is set for third-party tools but not for video, and lacks top-navigation', () => {
    expect(embedSandboxFor('https://cal.com/anna')).toBe(EMBED_SANDBOX);
    expect(embedSandboxFor('https://www.youtube.com/embed/abc')).toBeNull();
    expect(EMBED_SANDBOX).not.toContain('allow-top-navigation');
    expect(EMBED_SANDBOX).not.toContain('allow-modals');
  });
});

describe('isTrustedEmbedSrc: H5P on h5p.com', () => {
  const ok = [
    'https://myorg.h5p.com/content/1291234567890123456/embed',
    'https://my-org.h5p.com/content/1291234567890123456/embed/',
    'https://a1.h5p.com/content/12/embed?x=1',
    '<iframe src="https://myorg.h5p.com/content/12/embed" allowfullscreen></iframe>'.match(/src="([^"]+)"/)![1],
  ];
  const bad = [
    'https://h5p.com/content/12/embed',
    'https://www.h5p.org/content/12/embed',
    'https://a.b.h5p.com/content/12/embed',
    'https://-org.h5p.com/content/12/embed',
    'https://org-.h5p.com/content/12/embed',
    'https://myorg.h5p.com.evil.com/content/12/embed',
    'https://evilh5p.com/content/12/embed',
    'https://myorg.h5p.comx/content/12/embed',
    'https://myorg.h5p.com/content/12',
    'https://myorg.h5p.com/content/12/edit',
    'https://myorg.h5p.com/content/12/embed/../edit',
    'https://myorg.h5p.com/content/abc/embed',
    'https://myorg.h5p.com/content/12/embedx',
    'https://myorg.h5p.com/',
    'https://myorg.h5p.com/login',
    'http://myorg.h5p.com/content/12/embed',
    'https://myorg.h5p.com:8443/content/12/embed',
    'https://user:pw@myorg.h5p.com/content/12/embed',
  ];
  it.each(ok)('allows %s', (src) => expect(isTrustedEmbedSrc(src)).toBe(true));
  it.each(bad)('refuses %s', (src) => expect(isTrustedEmbedSrc(src)).toBe(false));

  it('gets sandbox like the other third-party services', () => {
    expect(embedSandboxFor('https://myorg.h5p.com/content/12/embed')).toBe(EMBED_SANDBOX);
  });
});

describe('privacyEmbedSrc', () => {
  it('rewrites YouTube to youtube-nocookie.com and keeps path and parameters', () => {
    expect(privacyEmbedSrc('https://www.youtube.com/embed/abc?start=5')).toBe('https://www.youtube-nocookie.com/embed/abc?start=5');
    expect(privacyEmbedSrc('https://youtube.com/embed/abc')).toBe('https://www.youtube-nocookie.com/embed/abc');
    expect(privacyEmbedSrc('https://www.youtube-nocookie.com/embed/abc')).toBe('https://www.youtube-nocookie.com/embed/abc');
  });

  it('does not touch other YouTube paths or other hosts', () => {
    expect(privacyEmbedSrc('https://www.youtube.com/watch?v=abc')).toBe('https://www.youtube.com/watch?v=abc');
    expect(privacyEmbedSrc('https://evil.example/embed/abc')).toBe('https://evil.example/embed/abc');
    expect(privacyEmbedSrc('http://www.youtube.com/embed/abc')).toBe('http://www.youtube.com/embed/abc');
    expect(privacyEmbedSrc('inte en url')).toBe('inte en url');
  });

  it('adds dnt=1 for Vimeo, without duplicates', () => {
    expect(privacyEmbedSrc('https://player.vimeo.com/video/1')).toBe('https://player.vimeo.com/video/1?dnt=1');
    expect(privacyEmbedSrc('https://player.vimeo.com/video/1?dnt=0&h=a')).toBe('https://player.vimeo.com/video/1?dnt=1&h=a');
  });

  it('the result is still an allowed embed', () => {
    expect(isTrustedEmbedSrc(privacyEmbedSrc('https://www.youtube.com/embed/abc'))).toBe(true);
    expect(isTrustedEmbedSrc(privacyEmbedSrc('https://player.vimeo.com/video/1'))).toBe(true);
  });
});

describe('embedProviderFor', () => {
  it('gives provider and consent requirement for allowed embeds', () => {
    expect(embedProviderFor('https://www.youtube-nocookie.com/embed/a')).toEqual({ id: 'youtube', label: 'YouTube', needsConsent: true });
    expect(embedProviderFor('https://www.google.com/maps/embed?pb=1')).toEqual({ id: 'googlemaps', label: 'Google Maps', needsConsent: true });
    expect(embedProviderFor('https://open.spotify.com/embed/track/1')?.id).toBe('spotify');
    expect(embedProviderFor('https://abc.h5p.com/content/123/embed')?.id).toBe('h5p');
  });

  it('Bunny Stream requires no click', () => {
    expect(embedProviderFor(EMBED)).toEqual({ id: 'bunny', label: 'Bunny Stream', needsConsent: false });
  });

  it('unknown and unsafe addresses get no provider', () => {
    expect(embedProviderFor('https://evil.example/x')).toBeNull();
    expect(embedProviderFor('http://www.youtube.com/embed/a')).toBeNull();
    expect(embedProviderFor('javascript:alert(1)')).toBeNull();
    expect(embedProviderFor(null)).toBeNull();
  });
});
