/**
 * Removes metadata (EXIF/GPS, XMP, IPTC, comments, text chunks) from images
 * before upload to the public media bucket.
 *
 * Everything happens in binary on the file's bytes: no re-encoding, hence lossless and
 * without size increase, and it can be tested without canvas.
 *
 * - JPEG: keeps only the segments needed to draw the image (JFIF, ICC,
 *   Adobe, tables, frame, scan). APP1 (EXIF/XMP), APP3-13, APP15 and COM are
 *   removed. The orientation lives in EXIF and is preserved through a new minimal
 *   EXIF segment with only the Orientation tag. Data after EOI (e.g. embedded
 *   previews/motion images) is discarded.
 * - PNG: removes eXIf, tEXt, iTXt, zTXt and tIME. Orientation ≠ 1 is preserved in a
 *   minimal eXIf. Data after IEND is discarded.
 * - WebP: removes EXIF and XMP chunks, fixes the RIFF size and VP8X flags
 *   (animation untouched). Orientation ≠ 1 is preserved in a minimal EXIF chunk.
 * - GIF and non-images: unchanged.
 * - AVIF/HEIC/HEIF: metadata lives in ISOBMFF boxes referenced via file offsets
 *   (iloc); rewriting them without an image library is too risky. The file is rejected
 *   with a clear error instead of being uploaded with metadata.
 *
 * Errors must never lead to the original being uploaded silently: the functions throw
 * `ImageMetadataError`.
 */

export type ImageMetadataErrorCode = 'unsupported' | 'invalid';

export class ImageMetadataError extends Error {
  constructor(public code: ImageMetadataErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'ImageMetadataError';
  }
}

type Kind = 'jpeg' | 'png' | 'webp' | 'gif' | 'isobmff' | null;

const ISOBMFF_EXTENSIONS = ['avif', 'heic', 'heif'];

function ascii(b: Uint8Array, at: number, len: number): string {
  let s = '';
  for (let i = at; i < at + len && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}

function detectKind(b: Uint8Array): Kind {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'gif';
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') return 'isobmff';
  return null;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------- EXIF orientation ----------

/** Reads Orientation (1-8) from a TIFF structure (after any "Exif\0\0"). 1 if missing/broken. */
export function readExifOrientation(tiff: Uint8Array): number {
  if (tiff.length < 8) return 1;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return 1;
  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  if (dv.getUint16(2, little) !== 42) return 1;
  const ifd = dv.getUint32(4, little);
  if (ifd + 2 > tiff.length) return 1;
  const count = dv.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > tiff.length) return 1;
    if (dv.getUint16(e, little) === 0x0112) {
      const v = dv.getUint16(e + 8, little);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

/** Minimal TIFF structure (big endian) with only the Orientation tag. */
function minimalTiff(orientation: number): Uint8Array {
  return new Uint8Array([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // header, IFD0 at offset 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ]);
}

function stripExifPrefix(data: Uint8Array): Uint8Array {
  return ascii(data, 0, 6) === 'Exif\0\0' ? data.subarray(6) : data;
}

// ---------- JPEG ----------

function stripJpeg(b: Uint8Array): Uint8Array {
  const kept: Uint8Array[] = [];
  let orientation = 1;
  let i = 2; // after SOI
  let done = false;
  let exifAt = 0; // EXIF is placed after any JFIF (APP0)
  const hasMore = () => i < b.length;

  while (hasMore() && !done) {
    if (b[i] !== 0xff) throw new ImageMetadataError('invalid', 'jpeg: marker expected');
    while (i < b.length && b[i] === 0xff) i++; // padding
    const marker = b[i++];
    if (marker === undefined) throw new ImageMetadataError('invalid', 'jpeg: truncated');

    if (marker === 0xd9) { // EOI
      kept.push(new Uint8Array([0xff, 0xd9]));
      done = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      kept.push(new Uint8Array([0xff, marker]));
      continue;
    }
    if (i + 2 > b.length) throw new ImageMetadataError('invalid', 'jpeg: truncated');
    const len = (b[i] << 8) | b[i + 1];
    if (len < 2 || i + len > b.length) throw new ImageMetadataError('invalid', 'jpeg: bad length');
    const data = b.subarray(i + 2, i + len);
    const segment = b.subarray(i - 2, i + len); // FF xx + length + data
    i += len;

    const isApp = marker >= 0xe0 && marker <= 0xef;
    let keep = true;
    if (marker === 0xe1) {
      if (ascii(data, 0, 6) === 'Exif\0\0') {
        const o = readExifOrientation(data.subarray(6));
        if (o !== 1 && orientation === 1) orientation = o;
      }
      keep = false;
    } else if (marker === 0xe2) {
      keep = ascii(data, 0, 12) === 'ICC_PROFILE\0'; // not MPF/FlashPix
    } else if (isApp && marker !== 0xe0 && marker !== 0xee) {
      keep = false; // APP3-13 and APP15 (IPTC, Photoshop, Kodak etc.)
    } else if (marker === 0xfe) {
      keep = false; // comment
    }
    if (keep) {
      kept.push(segment);
      if (marker === 0xe0 && kept.length === 1) exifAt = 1;
    }

    if (marker === 0xda) { // SOS: scan data follows, up to the next real marker
      let j = i;
      while (j < b.length) {
        if (b[j] === 0xff && j + 1 < b.length) {
          const n = b[j + 1];
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7) || n === 0xff) { j += n === 0xff ? 1 : 2; continue; }
          break;
        }
        j++;
      }
      kept.push(b.subarray(i, j));
      i = j;
      if (j >= b.length) throw new ImageMetadataError('invalid', 'jpeg: no EOI');
    }
  }
  if (!done) throw new ImageMetadataError('invalid', 'jpeg: no EOI');

  if (orientation !== 1) {
    const tiff = minimalTiff(orientation);
    const payload = concat([new TextEncoder().encode('Exif\0\0'), tiff]);
    const len = payload.length + 2;
    const seg = concat([new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff]), payload]);
    // JFIF (APP0) must come first; EXIF right after.
    kept.splice(exifAt, 0, seg);
  }
  return concat([new Uint8Array([0xff, 0xd8]), ...kept]);
}

// ---------- PNG ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

function stripPng(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let orientation = 1;
  let i = 8;
  let ended = false;
  let insertAt = 1; // after IHDR
  while (i + 12 <= b.length) {
    const len = dv.getUint32(i);
    const type = ascii(b, i + 4, 4);
    const end = i + 12 + len;
    if (end > b.length) throw new ImageMetadataError('invalid', 'png: truncated chunk');
    if (type === 'eXIf') {
      const o = readExifOrientation(b.subarray(i + 8, i + 8 + len));
      if (o !== 1 && orientation === 1) orientation = o;
    }
    if (!PNG_DROP.has(type)) {
      parts.push(b.subarray(i, end));
      if (type === 'IHDR') insertAt = parts.length;
    }
    i = end;
    if (type === 'IEND') { ended = true; break; }
  }
  if (!ended) throw new ImageMetadataError('invalid', 'png: no IEND');
  if (orientation !== 1) parts.splice(insertAt, 0, pngChunk('eXIf', minimalTiff(orientation)));
  return concat(parts);
}

// ---------- WebP ----------

function webpChunk(type: string, data: Uint8Array): Uint8Array {
  const pad = data.length & 1;
  const out = new Uint8Array(8 + data.length + pad);
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

function stripWebp(b: Uint8Array): Uint8Array {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const riffEnd = Math.min(8 + dv.getUint32(4, true), b.length);
  const chunks: Uint8Array[] = [];
  let orientation = 1;
  let vp8xIndex = -1;
  let i = 12;
  while (i + 8 <= riffEnd) {
    const type = ascii(b, i, 4);
    const len = dv.getUint32(i + 4, true);
    const end = i + 8 + len + (len & 1);
    if (i + 8 + len > riffEnd) throw new ImageMetadataError('invalid', 'webp: truncated chunk');
    if (type === 'EXIF') {
      const o = readExifOrientation(stripExifPrefix(b.subarray(i + 8, i + 8 + len)));
      if (o !== 1 && orientation === 1) orientation = o;
    } else if (type !== 'XMP ') {
      if (type === 'VP8X') vp8xIndex = chunks.length;
      const chunk = b.slice(i, Math.min(end, riffEnd));
      // Missing padding in the last chunk must not give an odd offset for an added EXIF chunk.
      chunks.push(chunk.length & 1 ? concat([chunk, new Uint8Array(1)]) : chunk);
    }
    i = end;
  }
  if (chunks.length === 0) throw new ImageMetadataError('invalid', 'webp: no chunks');

  if (vp8xIndex >= 0) {
    // 8-byte chunk header, then a flag byte: 0x08 = EXIF, 0x04 = XMP
    const vp8x = chunks[vp8xIndex];
    vp8x[8] &= ~(0x08 | 0x04);
    if (orientation !== 1) {
      vp8x[8] |= 0x08;
      chunks.push(webpChunk('EXIF', minimalTiff(orientation))); // last, per spec
    }
  }
  // Without VP8X (simple WebP) the file cannot have EXIF/XMP.
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(b.subarray(0, 12));
  new DataView(header.buffer).setUint32(4, 4 + body.length, true);
  return concat([header, body]);
}

// ---------- public API ----------

function extOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name);
  return m ? m[1].toLowerCase() : '';
}

/**
 * Strips bytes. `name`/`mime` are used only to know whether something that is not
 * recognised should be an image anyway (then it is an error, not a silent pass-through).
 */
export function stripImageMetadataBytes(bytes: Uint8Array, name = '', mime = ''): Uint8Array {
  const kind = detectKind(bytes);
  const ext = extOf(name);
  const claimsImage = mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif', ...ISOBMFF_EXTENSIONS].includes(ext);

  if (kind === 'isobmff') {
    if (claimsImage || ISOBMFF_EXTENSIONS.includes(ext)) throw new ImageMetadataError('unsupported', 'avif/heic');
    return bytes; // e.g. m4a/mp4 (audio) is not covered
  }
  if (kind === 'gif') return bytes;
  if (kind === 'jpeg') return stripJpeg(bytes);
  if (kind === 'png') return stripPng(bytes);
  if (kind === 'webp') return stripWebp(bytes);
  if (claimsImage && mime !== 'image/svg+xml' && ext !== 'svg') {
    // Known image type by file extension but wrong content = broken; unknown format (TIFF, BMP …) = cannot be stripped.
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext) || ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) {
      throw new ImageMetadataError('invalid', 'not a recognised image');
    }
    throw new ImageMetadataError('unsupported', 'unrecognised image format');
  }
  return bytes;
}

function readFile(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => { // older environments (e.g. jsdom)
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(file);
  });
}

/** Strips an uploaded file. Non-images and GIF are returned unchanged (the same object). */
export async function stripImageMetadata(file: File): Promise<File> {
  const bytes = new Uint8Array(await readFile(file));
  const out = stripImageMetadataBytes(bytes, file.name, file.type);
  if (out === bytes) return file;
  return new File([out as Uint8Array<ArrayBuffer>], file.name, { type: file.type, lastModified: file.lastModified });
}
