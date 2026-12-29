import { IMAGE_EXTENSIONS, isImageUrl } from './images';

/**
 * Images missing from the zip are fetched from the old site via the edge function
 * `blog-import-fetch-image` (SSRF protection on the server). The function returns
 * bytes; the upload to media then happens here in the browser after the
 * metadata stripping, just as for the zip's images.
 *
 * If the function is missing, switched off (503 `integration_not_configured`) or
 * responds with an error, the fetching is silently aborted and the import behaves as before.
 */

export const REMOTE_BATCH_SIZE = 5;

export type RemoteImage = { bytes: Uint8Array; mime: string; ext: string };

export type InvokeFetch = (urls: string[]) => Promise<{ data: unknown; error: unknown }>;

export type RemoteFetchOutcome = {
  images: Map<string, RemoteImage>;
  /** The function could not be used (missing, switched off, error). */
  unavailable: boolean;
};

/** Only http(s) addresses to image files are sent; asking about the rest is pointless. */
export function remoteCandidates(urls: string[]): string[] {
  return [...new Set(urls)].filter((u) => {
    try {
      const p = new URL(u).protocol;
      return (p === 'http:' || p === 'https:') && isImageUrl(u);
    } catch {
      return false;
    }
  });
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

type ResultRow = { url?: unknown; ok?: unknown; mime?: unknown; ext?: unknown; data?: unknown };

export async function fetchRemoteImages(
  urls: string[],
  invoke: InvokeFetch,
  onBatch?: (done: number) => void,
): Promise<RemoteFetchOutcome> {
  const images = new Map<string, RemoteImage>();
  const wanted = new Set(urls);
  let done = 0;
  for (let i = 0; i < urls.length; i += REMOTE_BATCH_SIZE) {
    const batch = urls.slice(i, i + REMOTE_BATCH_SIZE);
    let res: { data: unknown; error: unknown };
    try {
      res = await invoke(batch);
    } catch {
      return { images, unavailable: true };
    }
    const rows = (res.data as { results?: unknown } | null)?.results;
    if (res.error || !Array.isArray(rows)) return { images, unavailable: true };
    for (const r of rows as ResultRow[]) {
      if (r?.ok !== true || typeof r.url !== 'string' || !wanted.has(r.url)) continue;
      if (typeof r.data !== 'string' || typeof r.ext !== 'string' || typeof r.mime !== 'string') continue;
      // Do not blindly trust the server: the type must be one of the image types.
      if (IMAGE_EXTENSIONS[r.ext] !== r.mime) continue;
      try {
        images.set(r.url, { bytes: fromBase64(r.data), mime: r.mime, ext: r.ext });
      } catch {
        /* broken base64 ⇒ the image counts as missing */
      }
    }
    done += batch.length;
    onBatch?.(done);
  }
  return { images, unavailable: false };
}
