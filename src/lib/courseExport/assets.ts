import type { CourseDoc } from './schema';

/** Path segment for public objects in the media bucket. */
export const MEDIA_PATH = '/storage/v1/object/public/media/';

/** Permitted asset file types. No .svg/.html/.js (can contain scripts). */
export const ALLOWED_EXTENSIONS: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
};

/** Own property (not via Object.prototype). */
export const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export const ASSET_PREFIX = 'asset:';

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name.split('?')[0]);
  return m ? m[1].toLowerCase() : '';
}

/**
 * Is a path in the zip safe and one of the three permitted locations? Blocks
 * `../`, absolute paths, backslash, hidden files and the null byte.
 */
export function isSafeZipPath(path: string): boolean {
  if (path === 'manifest.json' || path === 'course.json') return true;
  if (!/^assets\/[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/.test(path)) return false;
  if (path.includes('..')) return false;
  return hasOwn(ALLOWED_EXTENSIONS, extensionOf(path));
}

export function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mediaUrlRegex(prefix: string) {
  return new RegExp(`${escapeRegExp(prefix)}[^"'\\s)<>]+`, 'g');
}

/** All media URLs in the document (cover, attachments, src/href in HTML), without duplicates. */
export function collectMediaUrls(doc: CourseDoc, mediaPrefix: string): string[] {
  const found = new Set<string>();
  const add = (u?: string | null) => {
    if (u && u.startsWith(mediaPrefix)) found.add(u);
  };
  add(doc.coverImage);
  for (const m of doc.modules) {
    for (const l of m.lessons) {
      l.attachments.forEach((a) => add(a.file));
      for (const hit of l.html?.match(mediaUrlRegex(mediaPrefix)) ?? []) found.add(hit);
      for (const hit of l.text?.match(mediaUrlRegex(mediaPrefix)) ?? []) found.add(hit);
    }
  }
  return [...found];
}

/** All `asset:assets/…` references that the document uses. */
export function collectAssetRefs(doc: CourseDoc): string[] {
  const found = new Set<string>();
  const re = /asset:assets\/[A-Za-z0-9._-]+/g;
  const add = (u?: string | null) => {
    if (u?.startsWith(ASSET_PREFIX)) found.add(u);
  };
  add(doc.coverImage);
  for (const m of doc.modules) {
    for (const l of m.lessons) {
      l.attachments.forEach((a) => add(a.file));
      for (const hit of l.html?.match(re) ?? []) found.add(hit);
      for (const hit of l.text?.match(re) ?? []) found.add(hit);
    }
  }
  return [...found];
}

/**
 * Rewrites references in a document (copy). `pattern` (global) finds
 * references; `fn` returns the new URL, or `null` if it cannot be resolved:
 * the cover is reset, the attachment is removed and in texts the reference disappears.
 * Other URLs are left as they are.
 */
export function mapDocRefs(
  doc: CourseDoc,
  fn: (ref: string) => string | null,
  pattern: RegExp,
): CourseDoc {
  const out = structuredClone(doc);
  const exact = new RegExp(`^(?:${pattern.source})$`);
  const inText = (s?: string | null) =>
    s == null ? s : s.replace(new RegExp(pattern.source, 'g'), (hit) => fn(hit) ?? '');
  const field = (s: string) => (exact.test(s) ? fn(s) : s);

  out.coverImage = out.coverImage ? field(out.coverImage) : null;
  for (const m of out.modules) {
    for (const l of m.lessons) {
      l.attachments = l.attachments.flatMap((a) => {
        const f = field(a.file);
        return f == null ? [] : [{ ...a, file: f }];
      });
      l.html = inText(l.html);
      l.text = inText(l.text);
    }
  }
  return out;
}

export function mediaRegex(mediaPrefix: string) {
  return mediaUrlRegex(mediaPrefix);
}

export const ASSET_REF_REGEX = /asset:assets\/[A-Za-z0-9._-]+/g;

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Host names for external video links, so the import dialog can warn about domain lists. */
export function collectVideoHosts(doc: CourseDoc): string[] {
  const hosts = new Set<string>();
  const add = (u?: string | null) => {
    if (!u) return;
    try {
      hosts.add(new URL(u).host);
    } catch {
      /* an invalid URL is already stopped by the schema */
    }
  };
  add(doc.trailerUrl);
  for (const m of doc.modules) for (const l of m.lessons) {
    add(l.videoUrl);
    add(l.webinar?.recordedUrl);
  }
  return [...hosts].sort();
}
