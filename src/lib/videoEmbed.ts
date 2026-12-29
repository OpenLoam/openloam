/** Parses video links from admin (URL or pasted <iframe> code) into embed URLs. */
import { parseVideoAddress } from './videoAddress';

/** Takes src from <iframe> code. Ordinary URLs are returned trimmed. */
function extractSrc(input: string): string {
  const s = input.trim();
  const src = s.match(/\bsrc=["']([^"']+)["']/i)?.[1];
  return src ? src.replace(/&amp;/g, '&') : s;
}

/** Returns the URL (trimmed) if it is a valid http(s) URL, otherwise null. Everything else (javascript:, data:, …) is never shown. */
export function safeHttpUrl(input: string | null | undefined): string | null {
  let s = input?.trim();
  if (!s) return null;
  if (s.startsWith('//')) s = `https:${s}`;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : null;
  } catch {
    return null;
  }
}

/**
 * The only source for which iframes may exist in HTML from the database (used by
 * `renderLessonHtml`/`renderSafeHtml`, i.e. also after course import and in the raw-html block).
 * Exact host name (never wildcards/subdomains), https only without port and
 * credentials, and where possible a path prefix (matches whole segments).
 * `sandbox: true` = third-party tools (booking, maps, audio) that get a sandbox attribute.
 *
 * Exception: h5p.com gives each customer a subdomain of its own (`<org>.h5p.com`), so that rule
 * matches with `hostPattern` (exactly one label before `.h5p.com`) and requires the full path
 * `/content/<digits>/embed` via `pathPattern`.
 */
type EmbedRule = {
  host: string; hostPattern?: RegExp; path?: string; pathPattern?: RegExp; sandbox?: boolean;
  /** Provider id (consent is stored per provider) and display name for the click-to-load surface. */
  provider: string; label: string;
  /** false = no consent needed (EU host, no tracking), the embed loads directly. Default: consent required. */
  noConsent?: boolean;
};

const H5P_RULE: EmbedRule = {
  host: 'h5p.com', hostPattern: /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.h5p\.com$/, pathPattern: /^\/content\/\d+\/embed\/?$/, sandbox: true,
  provider: 'h5p', label: 'H5P',
};

const EMBED_RULES: EmbedRule[] = [
  // Video
  { host: 'www.youtube.com', provider: 'youtube', label: 'YouTube' }, { host: 'youtube.com', provider: 'youtube', label: 'YouTube' },
  { host: 'www.youtube-nocookie.com', provider: 'youtube', label: 'YouTube' }, { host: 'youtube-nocookie.com', provider: 'youtube', label: 'YouTube' },
  { host: 'player.vimeo.com', provider: 'vimeo', label: 'Vimeo' },
  // Bunny Stream (EU, no tracking): loads without click-to-load
  { host: 'iframe.mediadelivery.net', provider: 'bunny', label: 'Bunny Stream', noConsent: true },
  { host: 'player.mediadelivery.net', provider: 'bunny', label: 'Bunny Stream', noConsent: true },
  // Other services
  { host: 'open.spotify.com', path: '/embed', sandbox: true, provider: 'spotify', label: 'Spotify' },
  { host: 'cal.com', sandbox: true, provider: 'calcom', label: 'Cal.com' },
  { host: 'calendly.com', sandbox: true, provider: 'calendly', label: 'Calendly' },
  { host: 'www.google.com', path: '/maps/embed', sandbox: true, provider: 'googlemaps', label: 'Google Maps' },
  { host: 'w.soundcloud.com', path: '/player', sandbox: true, provider: 'soundcloud', label: 'SoundCloud' },
  { host: 'embed.podcasts.apple.com', sandbox: true, provider: 'applepodcasts', label: 'Apple Podcasts' },
  { host: 'zeeg.me', sandbox: true, provider: 'zeeg', label: 'Zeeg' },
  // Interactive content: only the embed link to a content item on h5p.com
  H5P_RULE,
];

/**
 * sandbox for third-party embeds: scripts and own origin (the tools need them),
 * forms and popup windows (booking, payment, "open in Google Maps"). Deliberately without
 * allow-top-navigation (the embed cannot redirect the page), allow-modals and
 * allow-downloads.
 */
export const EMBED_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox';

function matchEmbedRule(src: string | null | undefined): EmbedRule | null {
  const ok = safeHttpUrl(src);
  if (!ok) return null;
  const u = new URL(ok);
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  return EMBED_RULES.find((r) =>
    (r.hostPattern ? r.hostPattern.test(u.hostname) : r.host === u.hostname)
    && (!r.path || u.pathname === r.path || u.pathname.startsWith(`${r.path}/`))
    && (!r.pathPattern || r.pathPattern.test(u.pathname))) ?? null;
}

/** True if src is an https URL to a permitted embed (video, booking, map, audio). */
export function isTrustedEmbedSrc(src: string | null | undefined): boolean {
  return matchEmbedRule(src) !== null;
}

/** The sandbox value to set on the iframe, or null for video players (unchanged behaviour). */
export function embedSandboxFor(src: string | null | undefined): string | null {
  return matchEmbedRule(src)?.sandbox ? EMBED_SANDBOX : null;
}

/**
 * Provider of an allowed embed, or null when `src` is not allowed. `needsConsent` is true
 * for everything except hosts marked `noConsent` (Bunny). Click-to-load builds on this:
 * only srcs that already passed `EMBED_RULES` can ever be activated.
 */
export function embedProviderFor(src: string | null | undefined): { id: string; label: string; needsConsent: boolean } | null {
  const rule = matchEmbedRule(src);
  return rule ? { id: rule.provider, label: rule.label, needsConsent: !rule.noConsent } : null;
}

/**
 * Rewrites YouTube embeds to the privacy-enhanced host (youtube-nocookie.com) and adds
 * dnt=1 for Vimeo. Other srcs are returned unchanged. Saved `youtube.com/embed` URLs are
 * rewritten here at display time, so stored data needs no migration.
 */
export function privacyEmbedSrc(src: string): string {
  let u: URL;
  try {
    u = new URL(src);
  } catch {
    return src;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return src;
  if ((u.hostname === 'www.youtube.com' || u.hostname === 'youtube.com') && u.pathname.startsWith('/embed/')) {
    u.hostname = 'www.youtube-nocookie.com';
    return u.toString();
  }
  if (u.hostname === 'player.vimeo.com' && u.pathname.startsWith('/video/')) {
    u.searchParams.set('dnt', '1');
    return u.toString();
  }
  return src;
}

/**
 * True if `origin` (e.g. `event.origin`) belongs to the h5p.com rule: https, exactly one
 * label before `.h5p.com`, no port. The path is not part of an origin and is checked
 * instead on the iframe's src (see `h5pResize.ts`).
 */
export function isH5pOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  return u.origin === origin && u.protocol === 'https:' && !u.port && H5P_RULE.hostPattern!.test(u.hostname);
}

/** True if src is a permitted H5P embed (the same rule as in EMBED_RULES). */
export function isH5pEmbedSrc(src: string | null | undefined): boolean {
  const rule = matchEmbedRule(src);
  return rule === H5P_RULE;
}

/** Id and, for an unlisted film, the private code: vimeo.com/<id>/<code> or ?h=<code>. */
function extractVimeo(input: string): { id: string; code: string | null } | null {
  const url = extractSrc(input);
  const match = url.match(/(?:vimeo\.com\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?|player\.vimeo\.com\/video\/)(\d+)(?:\/([0-9a-f]{8,20})(?![0-9a-z]))?/);
  return match ? { id: match[1], code: match[2] ?? url.match(/[?&]h=([0-9a-zA-Z]+)/)?.[1] ?? null } : null;
}

export function extractVimeoId(url: string): string | null {
  return extractVimeo(url)?.id ?? null;
}

/** The film's page on Vimeo, with the private code if there is one. */
export function vimeoPageUrl(input: string): string | null {
  const film = extractVimeo(input);
  return film && `https://vimeo.com/${film.id}${film.code ? `/${film.code}` : ''}`;
}

/** Vimeo's player address. The player takes the private code as `h`; without it an unlisted film does not play. */
function vimeoPlayerUrl(input: string): string | null {
  const film = extractVimeo(input);
  return film && `https://player.vimeo.com/video/${film.id}${film.code ? `?h=${film.code}` : ''}`;
}

/**
 * Bunny Stream's player link, or null if it is not a Bunny link.
 * Accepts /embed/ and /play/ on all of Bunny's player hosts. Autoplay and preload
 * are turned off: Bunny's default is on, and preload costs traffic even for
 * someone who never starts the video.
 */
export function bunnyEmbedUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(extractSrc(input));
  } catch {
    return null;
  }
  if (!['iframe.mediadelivery.net', 'player.mediadelivery.net', 'video.bunnycdn.com'].includes(url.hostname)) return null;

  const path = url.pathname.match(/^\/(?:embed|play)\/(\d+)\/([0-9a-f-]{36})\/?$/i);
  if (!path) return null;

  if (url.hostname === 'video.bunnycdn.com') url.hostname = 'player.mediadelivery.net';
  url.protocol = 'https:';
  url.pathname = `/embed/${path[1]}/${path[2]}`;
  url.hash = '';
  url.searchParams.set('autoplay', 'false');
  url.searchParams.set('preload', 'false');
  return url.toString();
}

/** Embed URL for Bunny, YouTube and Vimeo. Null for everything else, e.g. direct video files. */
export function toEmbedUrl(input: string | null | undefined): string | null {
  if (!input?.trim()) return null;
  const r = safeHttpUrl(toEmbedUrlUnchecked(input));
  return r ? privacyEmbedSrc(r) : null;
}

function toEmbedUrlUnchecked(input: string): string | null {
  const bunny = bunnyEmbedUrl(input);
  if (bunny) return bunny;

  const src = extractSrc(input);
  if (/youtube(?:-nocookie)?\.com\/embed\//.test(src) || src.includes('player.vimeo.com/video/')) return src;

  const youtubeId = src.match(/(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/)?.[1];
  if (youtubeId) return `https://www.youtube.com/embed/${youtubeId}`;

  // Shorts, live and mobile addresses, by the rule for AI drafts, so that what it accepts always plays.
  const film = parseVideoAddress(src);
  if (film?.service === 'youtube') return `https://www.youtube.com/embed/${film.id}`;

  return vimeoPlayerUrl(src);
}

/**
 * The film at the top of a blog post and of the built-in start page: YouTube, Vimeo (without its own title and
 * portrait) or Bunny. Null for everything else.
 */
export function headerVideoSrc(input: string | null | undefined, vimeoColor = 'ffffff'): string | null {
  if (!input?.trim()) return null;
  const vimeo = vimeoPlayerUrl(input);
  if (vimeo && !bunnyEmbedUrl(input)) {
    return privacyEmbedSrc(`${vimeo}${vimeo.includes('?') ? '&' : '?'}color=${vimeoColor}&title=0&byline=0&portrait=0`);
  }
  const src = toEmbedUrl(input);
  return isTrustedEmbedSrc(src) ? src : null;
}

/** Like toEmbedUrl, but unknown formats are returned as they are (for fields that accept any iframe URL). */
export function toIframeSrc(input: string | null | undefined): string | null {
  if (!input?.trim()) return null;
  return toEmbedUrl(input) ?? safeHttpUrl(extractSrc(input));
}
