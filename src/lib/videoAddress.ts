/**
 * The one rule for which film addresses an AI may put in a draft: YouTube, Vimeo or Bunny Stream.
 *
 * Only the ids are taken from what was sent, and the address is built again from them, so no other parameter, no
 * other host and no embed code can come along. save_mcp_draft checks the built address once more
 * (migration 20261227100000).
 *
 * Two identical copies, because an edge function cannot import from src/: src/lib/videoAddress.ts and
 * supabase/functions/_shared/videoAddress.ts. src/test/videoAddress.test.ts fails when they differ, and checks that
 * the site plays every address built here.
 */
export type VideoAddress =
  | { service: 'youtube'; id: string }
  /** `code`: the film is unlisted and plays only with this code. */
  | { service: 'vimeo'; id: string; code?: string }
  | { service: 'bunny'; library: string; id: string };

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
/** Addresses of YouTube's own that look like an id: a playlist and a channel's live stream. */
const NOT_YOUTUBE_IDS = ['videoseries', 'live_stream'];
const VIMEO_CODE = /^[0-9a-f]{8,20}$/;

function youtube(id: string | null | undefined): VideoAddress | null {
  return id && YOUTUBE_ID.test(id) && !NOT_YOUTUBE_IDS.includes(id) ? { service: 'youtube', id } : null;
}

/** What the address points to, or null when it is not a film on one of the three services. */
export function parseVideoAddress(input: unknown): VideoAddress | null {
  if (typeof input !== 'string' || input.length > 500) return null;
  const address = input.trim();
  // The host is followed by a path or a query: no port, no user name, no trick with a backslash or a line break.
  if (!/^https:\/\/[a-z0-9.-]+[/?]/i.test(address) || /[\s<>"'\\]/.test(address)) return null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  const path = url.pathname;

  switch (url.hostname) {
    case 'youtu.be':
      return youtube(path.match(/^\/([^/]+)\/?$/)?.[1]);
    case 'youtube.com':
    case 'www.youtube.com':
    case 'm.youtube.com': {
      const ids = url.searchParams.getAll('v');
      if (/^\/watch\/?$/.test(path)) return ids.length === 1 ? youtube(ids[0]) : null;
      return youtube(path.match(/^\/(?:embed|shorts|live)\/([^/]+)\/?$/)?.[1]);
    }
    case 'youtube-nocookie.com':
    case 'www.youtube-nocookie.com':
      return youtube(path.match(/^\/embed\/([^/]+)\/?$/)?.[1]);
    case 'vimeo.com':
    case 'www.vimeo.com':
    case 'player.vimeo.com': {
      const found = url.hostname === 'player.vimeo.com'
        ? path.match(/^\/video\/([1-9]\d{0,11})\/?$/)
        : path.match(/^\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?([1-9]\d{0,11})(?:\/([^/]+))?\/?$/);
      if (!found) return null;
      const codes = [...(found[2] ? [found[2]] : []), ...url.searchParams.getAll('h')];
      if (!codes.length) return { service: 'vimeo', id: found[1] };
      // A code that is wrong or given twice is refused: without its code the film would not play.
      return VIMEO_CODE.test(codes[0]) && codes.every((c) => c === codes[0]) ? { service: 'vimeo', id: found[1], code: codes[0] } : null;
    }
    case 'player.mediadelivery.net':
    case 'iframe.mediadelivery.net':
    case 'video.bunnycdn.com': {
      const found = path.match(/^\/(?:embed|play)\/([1-9]\d{0,9})\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i);
      return found ? { service: 'bunny', library: found[1], id: found[2].toLowerCase() } : null;
    }
    default:
      return null;
  }
}

/** The address that is stored. */
export function videoAddress(v: VideoAddress): string {
  if (v.service === 'youtube') return `https://www.youtube.com/watch?v=${v.id}`;
  if (v.service === 'vimeo') return `https://vimeo.com/${v.id}${v.code ? `/${v.code}` : ''}`;
  return `https://player.mediadelivery.net/embed/${v.library}/${v.id}`;
}

/** Bunny and private Vimeo links are how films in paid courses are often shared. */
export const mayBePaidMaterial = (v: VideoAddress): boolean => v.service === 'bunny' || (v.service === 'vimeo' && !!v.code);
