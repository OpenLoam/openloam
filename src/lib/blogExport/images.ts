import { unzipSync } from 'fflate';
import { extensionOf } from '@/lib/courseExport/assets';
import { safeHttpUrl } from '@/lib/courseExport/cc/xml';
import { isSafeCartridgePath, LIMITS, ZipError } from '@/lib/courseExport/zip';

/**
 * Images in imported blog posts (the fallback path without an edge function).
 *
 * Images on the old site are never linked in (no hotlinking). An image remains
 * only if it already lives in this site's media bucket (e.g. a round trip) or
 * is in an uploaded zip with a WordPress `uploads` folder; otherwise it is removed from the
 * HTML and reported.
 */

/** Image types that may come along. Never svg (can contain scripts). */
export const IMAGE_EXTENSIONS: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
};

export function isImageUrl(url: string): boolean {
  return extensionOf(url) in IMAGE_EXTENSIONS;
}

/**
 * The key in `uploads` for an image URL: the path after `/wp-content/uploads/`
 * (or `/files/` on older WordPress.com), decoded and lowercased. `null` if
 * the URL does not point there.
 */
export function uploadsKey(url: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  const m = /\/(?:wp-content\/uploads|files)\/(.+)$/i.exec(path);
  return m ? m[1].toLowerCase() : null;
}

/** `bild-1024x768.jpg` ⇒ `bild.jpg` (WordPress size variants point to the original). */
export function stripSizeSuffix(key: string): string {
  return key.replace(/-\d+x\d+(\.[a-z0-9]+)$/i, '$1');
}

/** The key for a path in the zip: the part after the last `uploads/`, otherwise the whole path. */
export function zipPathKey(path: string): string {
  const lower = path.toLowerCase();
  const i = lower.lastIndexOf('uploads/');
  return i >= 0 ? lower.slice(i + 'uploads/'.length) : lower;
}

export type UploadsIndex = {
  /** Key ⇒ path in the zip. */
  byKey: Map<string, string>;
  data: Uint8Array;
};

/** Reads the zip's table of contents (no unpacking). Unsafe paths and non-images are ignored. */
export function indexUploadsZip(data: Uint8Array): UploadsIndex {
  if (data.byteLength > LIMITS.maxZipBytes) throw new ZipError('too_large');
  const byKey = new Map<string, string>();
  let count = 0;
  try {
    unzipSync(data, {
      filter(file) {
        // A media library often has thousands of size variants, hence a higher cap than the course import.
        if (++count > MAX_UPLOADS_ENTRIES) throw new ZipError('too_many_files');
        const name = file.name;
        if (name.endsWith('/') || !isSafeCartridgePath(name) || !(extensionOf(name) in IMAGE_EXTENSIONS)) return false;
        const key = zipPathKey(name);
        if (!byKey.has(key)) byKey.set(key, name);
        return false;
      },
    });
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw new ZipError('not_zip');
  }
  return { byKey, data };
}

export const MAX_UPLOADS_ENTRIES = 50_000;

/** The path in the zip for an image URL: exact variant first, then the original. */
export function findInUploads(index: UploadsIndex, url: string): string | null {
  const key = uploadsKey(url);
  if (!key) return null;
  return index.byKey.get(key) ?? index.byKey.get(stripSizeSuffix(key)) ?? null;
}

/** Unpacks only the files that are needed, with the same size limits as the course import. */
export function extractFromUploads(index: UploadsIndex, paths: string[]): Record<string, Uint8Array> {
  const wanted = new Set(paths);
  let total = 0;
  let out: Record<string, Uint8Array>;
  try {
    out = unzipSync(index.data, {
      filter(file) {
        if (!wanted.has(file.name)) return false;
        if (file.originalSize > LIMITS.maxFileBytes) throw new ZipError('file_too_large', file.name);
        total += file.originalSize;
        if (total > LIMITS.maxTotalUnpackedBytes) throw new ZipError('too_large');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw new ZipError('not_zip');
  }
  for (const [name, bytes] of Object.entries(out)) {
    if (bytes.byteLength > LIMITS.maxFileBytes) throw new ZipError('file_too_large', name);
  }
  return out;
}

/** Image URLs (img src, links to image files) in HTML, without duplicates. */
export function collectImageUrls(html: string): string[] {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const found = new Set<string>();
  tpl.content.querySelectorAll('img[src]').forEach((img) => found.add(img.getAttribute('src')!));
  tpl.content.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href')!;
    if (isImageUrl(href) && uploadsKey(href)) found.add(href);
  });
  return [...found];
}

/**
 * Rewrites images in (already sanitised) HTML. `resolve` gives a new URL or `null`:
 * then `<img>` is removed and a link to the image file is unwrapped (the link text is kept).
 * `srcset`/`sizes` are always removed, so that no variants on the old site are loaded.
 */
export function rewriteImages(html: string, resolve: (url: string) => string | null): { html: string; removed: string[] } {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const removed = new Set<string>();
  tpl.content.querySelectorAll('img, source').forEach((el) => {
    el.removeAttribute('srcset');
    el.removeAttribute('sizes');
  });
  tpl.content.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src');
    const next = src ? resolve(src) : null;
    if (next) img.setAttribute('src', next);
    else {
      if (src) removed.add(src);
      img.remove();
    }
  });
  tpl.content.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href')!;
    if (!isImageUrl(href) || !uploadsKey(href)) return;
    const next = resolve(href);
    if (next) a.setAttribute('href', next);
    else a.replaceWith(...Array.from(a.childNodes));
  });
  // Audio and video are not loaded from the old site: the player becomes an ordinary link.
  tpl.content.querySelectorAll('video, audio').forEach((media) => {
    const srcs = [media.getAttribute('src'), ...Array.from(media.querySelectorAll('source')).map((x) => x.getAttribute('src'))]
      .filter((x): x is string => !!x);
    const kept = srcs.map((u) => resolve(u)).filter((x): x is string => !!x);
    if (srcs.length > 0 && kept.length === srcs.length) return;
    const href = safeHttpUrl(srcs[0]);
    const p = tpl.ownerDocument.createElement('p');
    if (href) {
      const a = tpl.ownerDocument.createElement('a');
      a.setAttribute('href', href);
      a.textContent = href;
      p.append(a);
    }
    media.replaceWith(p);
  });
  // Empty figures (image removed, no caption) are cleaned away.
  tpl.content.querySelectorAll('figure').forEach((f) => {
    if (!f.querySelector('img, iframe, video, audio') && !(f.textContent ?? '').trim()) f.remove();
  });
  return { html: tpl.innerHTML, removed: [...removed] };
}
