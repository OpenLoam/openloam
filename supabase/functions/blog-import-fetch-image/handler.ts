// Handler for blog-import-fetch-image. Dependencies are injected for the tests.
//
// The function fetches images from the old site for the blog import and returns the
// bytes (base64) to the browser. The browser strips metadata with prepareImageBytes
// and uploads to media as today, so that every image goes the same way as an
// upload. The function thus writes nothing itself.
//
// Opt-in: without the secret BLOG_IMAGE_FETCH=on it responds 503 integration_not_configured,
// and the import does as before (the zip or removed images).
import type { AuthzResult } from '../_shared/authz.ts';
import { notConfigured } from '../_shared/integration.ts';
import { FetchImageError, fetchImageSafely, type ResolveDns } from './logic.ts';

export const MAX_URLS_PER_CALL = 5;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

export interface HandlerDeps {
  requireAdmin: (req: Request) => Promise<AuthzResult>;
  fetch: typeof fetch;
  resolveDns: ResolveDns;
  env: (name: string) => string | undefined;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export type FetchResult =
  | { url: string; ok: true; mime: string; ext: string; data: string }
  | { url: string; ok: false; error: string };

export function createHandler(deps: HandlerDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

    const auth = await deps.requireAdmin(req);
    if (auth.ok === false) {
      return auth.reason === 'forbidden' ? json({ error: 'forbidden' }, 403) : json({ error: 'unauthorized' }, 401);
    }
    if ((deps.env('BLOG_IMAGE_FETCH') ?? '').toLowerCase() !== 'on') return notConfigured('blog_image_fetch', corsHeaders);

    let urls: unknown;
    try {
      urls = ((await req.json()) as { urls?: unknown })?.urls;
    } catch {
      return json({ error: 'invalid_body' }, 400);
    }
    if (!Array.isArray(urls) || urls.length === 0 || urls.some((u) => typeof u !== 'string')) {
      return json({ error: 'invalid_body' }, 400);
    }
    if (urls.length > MAX_URLS_PER_CALL) return json({ error: 'too_many_urls', max: MAX_URLS_PER_CALL }, 400);

    const results: FetchResult[] = [];
    let total = 0;
    // One at a time: easier to keep memory and the size cap under control.
    for (const url of urls as string[]) {
      try {
        const img = await fetchImageSafely(url, {
          fetch: deps.fetch,
          resolveDns: deps.resolveDns,
          maxBytes: Math.min(MAX_TOTAL_BYTES - total, 15 * 1024 * 1024),
        });
        total += img.bytes.byteLength;
        results.push({ url, ok: true, mime: img.mime, ext: img.ext, data: toBase64(img.bytes) });
      } catch (e) {
        // Only the error code goes back, never resolved addresses or details.
        results.push({ url, ok: false, error: e instanceof FetchImageError ? e.code : 'fetch_failed' });
      }
    }
    return json({ results });
  };
}
