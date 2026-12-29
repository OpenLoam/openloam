/**
 * Prepares an image for upload to the media bucket: the format is converted if needed,
 * large images are shrunk and metadata is stripped.
 *
 * Converting: AVIF/HEIC/HEIF (and TIFF/BMP) cannot be stripped in binary form (see
 * stripImageMetadata.ts). They are decoded in the browser (`createImageBitmap`) and re-encoded as
 * JPEG or, with transparency, WebP (PNG if the browser cannot write WebP). If the browser cannot
 * decode the format (e.g. HEIC in Chrome/Firefox), `ImageMetadataError('unsupported')` is thrown –
 * never a silent upload of the original.
 *
 * Shrinking: a JPEG, PNG or WebP that is wider than MAX_WIDTH or larger than SMALL_BYTES is
 * re-encoded. Anything that goes wrong there, or a result that is not clearly smaller, gives the
 * original pixels – which have already been stripped. See `encodeBest` for the choice of format.
 *
 * In both cases the EXIF rotation is baked into the pixels (`imageOrientation: 'from-image'`) and
 * canvas writes no metadata, so no Orientation tag follows along and rotates a second time. Canvas
 * is sRGB: the browser converts from the colour profile of the image, so colours do not shift, but
 * the most saturated colours of a wide-gamut photo (Display P3) are toned down slightly.
 *
 * The re-encoder is injectable (`ImageConverter`) so the logic can be tested without image decoding.
 */
import { readImageInfo, type ImageKind } from './imageInfo';
import { ImageMetadataError, stripImageMetadataBytes } from './stripImageMetadata';

export type ConvertedImage = { bytes: Uint8Array; mime: string };
/** What is known about the image before decoding. `other` = AVIF/HEIC/TIFF/BMP. */
export type ConvertHint = { kind: ImageKind | 'other' };
/**
 * Decodes an image, scales it down to `targetSize` and re-encodes it to JPEG/WebP/PNG.
 * Throws ImageMetadataError('unsupported') if that fails.
 */
export type ImageConverter = (source: Blob, hint: ConvertHint) => Promise<ConvertedImage>;

/** `converted` = the image was re-encoded (new format and/or shrunk): name, type and size may differ. */
export type PreparedImage = { bytes: Uint8Array; name: string; mime: string; converted: boolean };

/**
 * The limit is on the width, not the longest side: a portrait photo can be used as a hero across the
 * whole page and would be blurry at 1125 px, and a tall infographic would become unreadable. A
 * landscape photo is 2000 px on its longest side either way.
 */
export const MAX_WIDTH = 2000;
/** iOS Safari cannot draw a larger canvas (16.7 million pixels). Only very tall images reach it. */
const MAX_OUTPUT_PIXELS = 16_000_000;
/** Decoding takes 4 bytes per pixel. Beyond this the tab may run out of memory: the image is left alone. */
export const MAX_DECODE_PIXELS = 100_000_000;
/** Images within MAX_WIDTH up to this size are left alone (logos, line art, already optimised photos). */
export const SMALL_BYTES = 500 * 1024;
/** The result must be at most this share of the original. Also stops repeated loss on export and re-import. */
const MAX_RATIO = 0.8;
/** A PNG with at least this many bytes per pixel is a photo; screenshots and line art compress far better. */
const PHOTO_BYTES_PER_PIXEL = 1;

const CONVERT_EXTENSIONS = ['avif', 'heic', 'heif', 'tif', 'tiff', 'bmp'];
const MIME_EXTENSION: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };
const QUALITY = 0.85;

function ascii(b: Uint8Array, at: number, len: number): string {
  let s = '';
  for (let i = at; i < at + len && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}

/** HEIC/HEIF (including -sequence variants) by file extension or MIME type. */
export function isHeicFile(file: { name?: string; type?: string } | string, mime = ''): boolean {
  const name = typeof file === 'string' ? file : file.name ?? '';
  const type = (typeof file === 'string' ? mime : file.type ?? '').toLowerCase();
  return /\.(heic|heif)$/i.test(name) || /^image\/(heic|heif)(-sequence)?$/.test(type);
}

/**
 * i18n key (namespace `admin`) for the error when an image cannot be stripped of metadata.
 * HEIC/HEIF get a step-by-step instruction; other formats the general text.
 */
export function imageUploadErrorKey(err: unknown, file: { name?: string; type?: string }): string {
  if (!(err instanceof ImageMetadataError) || err.code !== 'unsupported') return 'media.metadataFailed';
  return isHeicFile(file) ? 'media.metadataUnsupportedHeic' : 'media.metadataUnsupported';
}

function extOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name);
  return m ? m[1].toLowerCase() : '';
}

/** Changes the file extension (adds it if missing). */
export function withExtension(name: string, ext: string): string {
  return /\.[A-Za-z0-9]{1,8}$/.test(name) ? name.replace(/\.[A-Za-z0-9]{1,8}$/, `.${ext}`) : `${name}.${ext}`;
}

/** Should the image be re-encoded before stripping? Applies to AVIF/HEIC/HEIF (ISOBMFF), TIFF and BMP. */
export function needsConversion(bytes: Uint8Array, name = '', mime = ''): boolean {
  const ext = extOf(name);
  const claimsImage = mime.startsWith('image/') || CONVERT_EXTENSIONS.includes(ext);
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === 'ftyp') return claimsImage; // m4a/mp4 (audio) is not covered
  const tiff = bytes.length >= 4 && ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 0x2a));
  if (tiff) return true;
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return ext === 'bmp' || mime === 'image/bmp';
  return false;
}

/** The size to draw at: never larger than the original, proportions kept. */
export function targetSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_WIDTH / width, Math.sqrt(MAX_OUTPUT_PIXELS / (width * height)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

type EncodeInput = { kind: ConvertHint['kind']; hasAlpha: boolean; pixels: number; sourceBytesPerPixel: number };

/**
 * Chooses the format. Nobody knows at upload what an image will be used for: a course cover also
 * becomes the link preview and a logo ends up in emails, where WebP is not shown everywhere. JPEG and
 * PNG therefore never become WebP; only what cannot be shown there anyway does (WebP, AVIF …).
 *
 * - JPEG → JPEG. WebP → WebP (JPEG if the browser cannot write WebP and nothing is transparent).
 * - PNG → JPEG only for an opaque photo, otherwise PNG, so that text and lines stay sharp.
 * - Others → JPEG, with transparency WebP or PNG.
 *
 * `encode` returns null when the browser cannot write the format.
 */
export async function encodeBest(
  { kind, hasAlpha, pixels, sourceBytesPerPixel }: EncodeInput,
  encode: (mime: string) => Promise<ConvertedImage | null>,
): Promise<ConvertedImage> {
  let out: ConvertedImage | null;
  if (kind === 'png') {
    const maybePhoto = !hasAlpha && sourceBytesPerPixel >= PHOTO_BYTES_PER_PIXEL;
    out = await encode('image/png');
    // Measured again on our own PNG: a badly compressed screenshot is large but not a photo.
    if (maybePhoto && out && out.bytes.byteLength / pixels >= PHOTO_BYTES_PER_PIXEL) out = await encode('image/jpeg');
  } else if (kind === 'webp') {
    out = await encode('image/webp') ?? (hasAlpha ? null : await encode('image/jpeg'));
  } else if (hasAlpha) {
    out = await encode('image/webp') ?? await encode('image/png'); // e.g. Safari
  } else {
    out = await encode('image/jpeg');
  }
  if (!out) throw new ImageMetadataError('unsupported', 'encoding failed');
  return out;
}

type Canvas = OffscreenCanvas | HTMLCanvasElement;

function createCanvas(width: number, height: number): { canvas: Canvas; ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D } {
  const canvas: Canvas = typeof OffscreenCanvas === 'function'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new ImageMetadataError('unsupported', 'no 2d context');
  return { canvas, ctx };
}

/**
 * Browsers with fingerprinting protection (Tor, Firefox with resistFingerprinting) hand out noise
 * instead of the canvas content. That must never be uploaded as the image.
 */
function assertCanvasIsReadable(): void {
  const { ctx } = createCanvas(4, 4);
  ctx.fillStyle = 'rgb(200, 100, 50)';
  ctx.fillRect(0, 0, 4, 4);
  const data = ctx.getImageData(0, 0, 4, 4).data;
  const expected = [200, 100, 50, 255];
  if (data.some((v, i) => Math.abs(v - expected[i % 4]) > 8)) {
    throw new ImageMetadataError('unsupported', 'canvas is not readable');
  }
}

async function canvasToBlob(canvas: Canvas, type: string): Promise<Blob | null> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality: QUALITY });
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
}

/** Default re-encoder: createImageBitmap + canvas (OffscreenCanvas where available). */
export const browserImageConverter: ImageConverter = async (source, { kind }) => {
  if (typeof createImageBitmap !== 'function') throw new ImageMetadataError('unsupported', 'no createImageBitmap');
  assertCanvasIsReadable();
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
  } catch {
    throw new ImageMetadataError('unsupported', 'browser cannot decode this image');
  }
  try {
    const { width, height } = targetSize(bitmap.width, bitmap.height);
    const sourceBytesPerPixel = source.size / (bitmap.width * bitmap.height);
    const { canvas, ctx } = createCanvas(width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close(); // the full-size pixels are not needed while encoding

    // A canvas the browser has no memory for stays empty without an error.
    if (kind === 'jpeg' && ctx.getImageData(width >> 1, height >> 1, 1, 1).data[3] === 0) {
      throw new ImageMetadataError('unsupported', 'nothing was drawn');
    }
    let hasAlpha = false;
    if (kind !== 'jpeg') {
      const pixels = ctx.getImageData(0, 0, width, height).data;
      let visible = false;
      for (let i = 3; i < pixels.length && !(hasAlpha && visible); i += 4) {
        if (pixels[i] < 255) hasAlpha = true;
        if (pixels[i] > 0) visible = true;
      }
      if (!visible) throw new ImageMetadataError('unsupported', 'nothing was drawn');
    }
    return await encodeBest({ kind, hasAlpha, pixels: width * height, sourceBytesPerPixel }, async (mime) => {
      const blob = await canvasToBlob(canvas, mime);
      // A browser that cannot write the format answers with PNG instead.
      return blob?.type === mime ? { bytes: new Uint8Array(await blob.arrayBuffer()), mime } : null;
    });
  } finally {
    bitmap.close();
  }
};

/** The file name for a re-encoded image; `.jpeg` is kept when the format is still JPEG. */
function nameFor(name: string, mime: string): string {
  const ext = MIME_EXTENSION[mime];
  if (!ext) throw new ImageMetadataError('unsupported', `unexpected output ${mime}`);
  const current = extOf(name).replace('jpeg', 'jpg');
  return current === ext ? name : withExtension(name, ext);
}

/**
 * A smaller version of an already stripped image, or null if it should be kept as it is: small,
 * animated, too large to decode, not decodable, or not clearly smaller afterwards.
 */
async function shrink(stripped: Uint8Array, name: string, convert: ImageConverter): Promise<PreparedImage | null> {
  const info = readImageInfo(stripped);
  if (!info || info.animated) return null;
  const { kind, width, height } = info;
  if (width <= MAX_WIDTH && stripped.byteLength <= SMALL_BYTES) return null;
  if (width * height > MAX_DECODE_PIXELS) return null;
  try {
    const out = await convert(new Blob([stripped as Uint8Array<ArrayBuffer>], { type: `image/${kind}` }), { kind });
    const newName = nameFor(name, out.mime);
    const bytes = stripImageMetadataBytes(out.bytes, newName, out.mime);
    if (bytes.byteLength > stripped.byteLength * MAX_RATIO) return null;
    return { bytes, name: newName, mime: out.mime, converted: true };
  } catch {
    return null; // the stripped original is always a valid answer
  }
}

/**
 * Re-encodes or shrinks if needed and strips metadata. Returns new bytes, possibly a new file name
 * (extension following the format) and MIME type. Throws ImageMetadataError.
 */
export async function prepareImageBytes(
  bytes: Uint8Array,
  name = '',
  mime = '',
  convert: ImageConverter = browserImageConverter,
): Promise<PreparedImage> {
  if (needsConversion(bytes, name, mime)) {
    const out = await convert(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }), { kind: 'other' });
    const newName = nameFor(name, out.mime);
    return { bytes: stripImageMetadataBytes(out.bytes, newName, out.mime), name: newName, mime: out.mime, converted: true };
  }
  const stripped = stripImageMetadataBytes(bytes, name, mime);
  return await shrink(stripped, name, convert) ?? { bytes: stripped, name, mime, converted: false };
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

/**
 * Prepares an uploaded file. Non-images and GIF are returned unchanged (the same
 * object); re-encoded images get the file extension and MIME type of their format.
 */
export async function prepareImage(file: File, convert: ImageConverter = browserImageConverter): Promise<File> {
  const bytes = new Uint8Array(await readFile(file));
  const out = await prepareImageBytes(bytes, file.name, file.type, convert);
  if (!out.converted && out.bytes === bytes) return file;
  return new File([out.bytes as Uint8Array<ArrayBuffer>], out.name, { type: out.mime || file.type, lastModified: file.lastModified });
}
