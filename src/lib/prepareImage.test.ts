import { describe, expect, it, vi } from 'vitest';
import sv from '../../language-packs/sv/locales/admin.json';
import en from '@/i18n/locales/en/admin.json';
import { makeJpeg, makePng, makeWebp } from './__fixtures__/images';
import {
  encodeBest, imageUploadErrorKey, isHeicFile, MAX_WIDTH, needsConversion, prepareImage, prepareImageBytes, SMALL_BYTES,
  targetSize, withExtension, type ConvertedImage, type ImageConverter,
} from './prepareImage';
import { ImageMetadataError } from './stripImageMetadata';

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));
const avif = cat(new Uint8Array([0, 0, 0, 0x1c]), enc('ftypavif'), new Uint8Array(20));
const heic = cat(new Uint8Array([0, 0, 0, 0x1c]), enc('ftypheic'), new Uint8Array(20));
const m4a = cat(new Uint8Array([0, 0, 0, 0x1c]), enc('ftypM4A '), new Uint8Array(20));

/** JPEG with an EXIF segment (GPS text) that should disappear, and Orientation 6. */
function jpegWithExif(): Uint8Array {
  const tiff = new Uint8Array([
    0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
  ]);
  const payload = cat(enc('Exif\0\0'), tiff, enc('GPSSECRET'));
  const len = payload.length + 2;
  return cat(
    new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff]), payload,
    new Uint8Array([0xff, 0xdb, 0, 2, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]),
  );
}

const jpegConverter = (bytes = jpegWithExif()): ImageConverter => vi.fn(async () => ({ bytes, mime: 'image/jpeg' }));

describe('needsConversion', () => {
  it('AVIF/HEIC/TIFF/BMP should be re-encoded', () => {
    expect(needsConversion(avif, 'a.avif', 'image/avif')).toBe(true);
    expect(needsConversion(heic, 'a.heic', '')).toBe(true);
    expect(needsConversion(avif, 'foto.jpg', 'image/jpeg')).toBe(true); // wrong extension, right content
    expect(needsConversion(cat(new Uint8Array([0x49, 0x49, 0x2a, 0]), new Uint8Array(8)), 'a.tiff', 'image/tiff')).toBe(true);
    expect(needsConversion(enc('BM......'), 'a.bmp', 'image/bmp')).toBe(true);
  });
  it('JPEG, PNG, GIF, audio in MP4 and other files are not re-encoded', () => {
    expect(needsConversion(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'a.jpg', 'image/jpeg')).toBe(false);
    expect(needsConversion(m4a, 'a.m4a', 'audio/mp4')).toBe(false);
    expect(needsConversion(enc('BM som text'), 'a.txt', 'text/plain')).toBe(false);
    expect(needsConversion(enc('%PDF-1.4'), 'a.pdf', 'application/pdf')).toBe(false);
  });
});

describe('withExtension', () => {
  it('changes or adds an extension', () => {
    expect(withExtension('IMG_1.HEIC', 'jpg')).toBe('IMG_1.jpg');
    expect(withExtension('bild.min.avif', 'webp')).toBe('bild.min.webp');
    expect(withExtension('bild', 'jpg')).toBe('bild.jpg');
  });
});

describe('prepareImageBytes', () => {
  it('AVIF is converted: the re-encoder is called, name and MIME change', async () => {
    const convert = jpegConverter();
    const out = await prepareImageBytes(avif, 'foto.avif', 'image/avif', convert);
    expect(convert).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ name: 'foto.jpg', mime: 'image/jpeg', converted: true });
  });

  it('the result goes through the metadata stripping (EXIF/GPS gone)', async () => {
    const out = await prepareImageBytes(heic, 'IMG_1.HEIC', 'image/heic', jpegConverter());
    expect(new TextDecoder('latin1').decode(out.bytes)).not.toContain('GPSSECRET');
    // Orientation is preserved only if the re-encoder left one; here one remains and the stripping preserves it as before.
    expect(out.bytes[0]).toBe(0xff);
  });

  it('a re-encoded image without metadata gets no Orientation tag', async () => {
    const clean = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 2, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);
    const out = await prepareImageBytes(avif, 'a.avif', 'image/avif', jpegConverter(clean));
    expect(new TextDecoder('latin1').decode(out.bytes)).not.toContain('Exif');
  });

  it('WebP result gives .webp', async () => {
    const webp = cat(enc('RIFF'), new Uint8Array([12, 0, 0, 0]), enc('WEBP'), enc('VP8 '), new Uint8Array([0, 0, 0, 0]));
    const out = await prepareImageBytes(avif, 'a.avif', 'image/avif', async () => ({ bytes: webp, mime: 'image/webp' }));
    expect(out).toMatchObject({ name: 'a.webp', mime: 'image/webp' });
  });

  it('decoding errors give unsupported (today\'s error message is kept)', async () => {
    const fail: ImageConverter = async () => { throw new ImageMetadataError('unsupported'); };
    await expect(prepareImageBytes(heic, 'a.heic', 'image/heic', fail)).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('the default re-encoder without createImageBitmap (jsdom) gives unsupported', async () => {
    await expect(prepareImageBytes(heic, 'a.heic', 'image/heic')).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('an unknown output type from the re-encoder is refused', async () => {
    const bad: ImageConverter = async () => ({ bytes: jpegWithExif(), mime: 'image/gif' });
    await expect(prepareImageBytes(avif, 'a.avif', 'image/avif', bad)).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('a small JPEG does not go via the re-encoder but is stripped as before', async () => {
    const convert = jpegConverter();
    const out = await prepareImageBytes(jpegWithExif(), 'a.jpg', 'image/jpeg', convert);
    expect(convert).not.toHaveBeenCalled();
    expect(out).toMatchObject({ name: 'a.jpg', mime: 'image/jpeg', converted: false });
    expect(new TextDecoder('latin1').decode(out.bytes)).not.toContain('GPSSECRET');
  });

  it('m4a and PDF are passed through unchanged', async () => {
    expect((await prepareImageBytes(m4a, 'a.m4a', 'audio/mp4')).bytes).toBe(m4a);
  });
});

describe('shrinking', () => {
  const MB = 1024 * 1024;
  const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
  const gives = (bytes: Uint8Array, mime: string) => vi.fn<ImageConverter>(async () => ({ bytes, mime }));

  it('a wide or heavy image is re-encoded and stripped, and keeps its name when the format is the same', async () => {
    for (const [w, h, size] of [[4032, 3024, 5 * MB], [1600, 1200, 2 * MB], [2400, 100, SMALL_BYTES / 2]]) {
      const convert = gives(makeJpeg(2000, 1500, { size: 1000 }), 'image/jpeg');
      const out = await prepareImageBytes(makeJpeg(w, h, { size }), 'Hero.JPEG', 'image/jpeg', convert);
      expect(convert).toHaveBeenCalledTimes(1);
      expect(out).toMatchObject({ name: 'Hero.JPEG', mime: 'image/jpeg', converted: true });
      expect(out.bytes.byteLength).toBeLessThan(2000);
      expect(text(out.bytes)).not.toContain('GPSSECRET');
    }
  });

  it('the re-encoder is told the format and gets the stripped bytes', async () => {
    const convert = gives(makeJpeg(2000, 1500), 'image/jpeg');
    await prepareImageBytes(makePng(4000, 3000, { size: MB }), 'a.png', 'image/png', convert);
    const [blob, hint] = convert.mock.calls[0];
    expect(hint).toEqual({ kind: 'png' });
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeLessThan(makePng(4000, 3000, { size: MB }).byteLength);
  });

  it('a changed format changes extension and MIME type', async () => {
    const out = await prepareImageBytes(makePng(4000, 3000, { size: MB }), 'a.png', 'image/png', gives(makeJpeg(2000, 1500), 'image/jpeg'));
    expect(out).toMatchObject({ name: 'a.jpg', mime: 'image/jpeg', converted: true });
  });

  it('the name follows the real content when the extension was wrong', async () => {
    const out = await prepareImageBytes(makeJpeg(4000, 3000, { size: MB }), 'a.png', 'image/png', gives(makeJpeg(2000, 1500), 'image/jpeg'));
    expect(out).toMatchObject({ name: 'a.jpg', mime: 'image/jpeg' });
  });

  it('small images are left alone', async () => {
    const convert = gives(makeJpeg(1, 1), 'image/jpeg');
    for (const [bytes, name] of [
      [makePng(MAX_WIDTH, 800, { size: SMALL_BYTES - 1000 }), 'logo.png'],
      [makeJpeg(1000, 3000, { size: SMALL_BYTES - 1000 }), 'tall.jpg'],
      [makeJpeg(3000, 1000, { size: SMALL_BYTES - 1000, orientation: 6 }), 'rotated.jpg'], // shown as 1000x3000
    ] as const) {
      expect(await prepareImageBytes(bytes, name, '', convert)).toMatchObject({ name, converted: false });
    }
    expect(convert).not.toHaveBeenCalled();
  });

  it('a rotated photo is judged by the width it is shown with', async () => {
    for (const [w, h] of [[4000, 3000], [1000, 3000]]) { // shown as 3000x4000 and 3000x1000
      const convert = gives(makeJpeg(2000, 1500), 'image/jpeg');
      const out = await prepareImageBytes(makeJpeg(w, h, { size: SMALL_BYTES / 2, orientation: 6 }), 'a.jpg', '', convert);
      expect(out.converted).toBe(true);
    }
  });

  it('GIF, SVG and animated PNG/WebP are never re-encoded', async () => {
    const convert = gives(makeJpeg(1, 1), 'image/jpeg');
    const gif = new Uint8Array(2 * MB); gif.set(enc('GIF89a'));
    const svg = enc(`<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(MB)}</svg>`);
    expect((await prepareImageBytes(gif, 'a.gif', 'image/gif', convert)).bytes).toBe(gif);
    expect((await prepareImageBytes(svg, 'a.svg', 'image/svg+xml', convert)).bytes).toBe(svg);
    for (const [bytes, name] of [
      [makePng(4000, 3000, { size: MB, animated: true }), 'a.png'],
      [makeWebp(4000, 3000, { size: MB, animated: true }), 'a.webp'],
    ] as const) {
      expect(await prepareImageBytes(bytes, name, '', convert)).toMatchObject({ name, converted: false });
    }
    expect(convert).not.toHaveBeenCalled();
  });

  it('an image too large to decode is left alone', async () => {
    const convert = gives(makeJpeg(1, 1), 'image/jpeg');
    expect((await prepareImageBytes(makeJpeg(20000, 10000, { size: MB }), 'a.jpg', '', convert)).converted).toBe(false);
    expect(convert).not.toHaveBeenCalled();
  });

  it.each<[string, ImageConverter]>([
    ['cannot decode', async () => { throw new ImageMetadataError('unsupported'); }],
    ['fails in another way', async () => { throw new RangeError('out of memory'); }],
    ['gives a larger file', async () => ({ bytes: makeJpeg(2000, 1500, { size: 2 * MB }), mime: 'image/jpeg' })],
    ['gives a file that is only slightly smaller', async () => ({ bytes: makeJpeg(2000, 1500, { size: 0.9 * MB }), mime: 'image/jpeg' })],
    ['gives an unknown format', async () => ({ bytes: makeJpeg(1, 1), mime: 'image/gif' })],
    ['gives broken data', async () => ({ bytes: enc('nope'), mime: 'image/jpeg' })],
  ])('the stripped original is kept when the re-encoder %s', async (_, convert) => {
    const original = makeJpeg(4000, 3000, { size: MB });
    const out = await prepareImageBytes(original, 'a.jpg', 'image/jpeg', convert);
    expect(out).toMatchObject({ name: 'a.jpg', mime: 'image/jpeg', converted: false });
    expect(text(original)).toContain('GPSSECRET');
    expect(text(out.bytes)).not.toContain('GPSSECRET');
    expect(out.bytes.byteLength).toBeGreaterThan(MB);
  });

  it('a broken original is still refused', async () => {
    const broken = makeJpeg(4000, 3000, { size: MB }).subarray(0, MB / 2);
    await expect(prepareImageBytes(broken, 'a.jpg', 'image/jpeg', gives(makeJpeg(1, 1), 'image/jpeg'))).rejects.toMatchObject({ code: 'invalid' });
  });

  it('targetSize limits the width, keeps proportions and never enlarges', () => {
    expect(targetSize(4000, 3000)).toEqual({ width: 2000, height: 1500 });
    expect(targetSize(3024, 4032)).toEqual({ width: 2000, height: 2667 }); // portrait hero stays wide
    expect(targetSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(targetSize(1200, 9000)).toEqual({ width: 1200, height: 9000 }); // infographic stays readable
    expect(targetSize(9000, 1)).toEqual({ width: 2000, height: 1 });
    const tall = targetSize(3000, 60000); // the canvas limit of iOS Safari
    expect(tall.width * tall.height).toBeLessThanOrEqual(16_100_000);
  });
});

describe('encodeBest', () => {
  /** An encoder that writes `sizes[mime]` bytes and cannot write the formats that are missing. */
  const encoder = (sizes: Record<string, number>) => async (mime: string): Promise<ConvertedImage | null> =>
    mime in sizes ? { bytes: new Uint8Array(sizes[mime]), mime } : null;
  const all = { 'image/jpeg': 100, 'image/png': 2000, 'image/webp': 90 };
  const base = { hasAlpha: false, pixels: 1000, sourceBytesPerPixel: 2 };

  it('JPEG and PNG never become WebP (link previews and emails)', async () => {
    expect((await encodeBest({ ...base, kind: 'jpeg' }, encoder(all))).mime).toBe('image/jpeg');
    expect((await encodeBest({ ...base, kind: 'png' }, encoder(all))).mime).toBe('image/jpeg'); // photo
    expect((await encodeBest({ ...base, kind: 'png', hasAlpha: true }, encoder(all))).mime).toBe('image/png');
  });

  it('PNG screenshots and line art stay PNG', async () => {
    expect((await encodeBest({ ...base, kind: 'png', sourceBytesPerPixel: 0.2 }, encoder(all))).mime).toBe('image/png');
    // Large only because it was badly compressed
    expect((await encodeBest({ ...base, kind: 'png' }, encoder({ ...all, 'image/png': 300 }))).mime).toBe('image/png');
  });

  it('WebP stays WebP; without WebP support JPEG, but never without the transparency', async () => {
    const safari = encoder({ 'image/jpeg': 100, 'image/png': 2000 });
    expect((await encodeBest({ ...base, kind: 'webp', hasAlpha: true }, encoder(all))).mime).toBe('image/webp');
    expect((await encodeBest({ ...base, kind: 'webp' }, safari)).mime).toBe('image/jpeg');
    await expect(encodeBest({ ...base, kind: 'webp', hasAlpha: true }, safari)).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('other formats: JPEG, or with transparency WebP or PNG', async () => {
    expect((await encodeBest({ ...base, kind: 'other' }, encoder(all))).mime).toBe('image/jpeg');
    expect((await encodeBest({ ...base, kind: 'other', hasAlpha: true }, encoder(all))).mime).toBe('image/webp');
    expect((await encodeBest({ ...base, kind: 'other', hasAlpha: true }, encoder({ 'image/png': 1 }))).mime).toBe('image/png');
  });
});

describe('prepareImage(File)', () => {
  it('gives a smaller File for a large photo', async () => {
    const file = new File([makeJpeg(4000, 3000, { size: 1024 * 1024 }) as Uint8Array<ArrayBuffer>], 'foto.jpg', { type: 'image/jpeg' });
    const out = await prepareImage(file, jpegConverter(makeJpeg(2000, 1500)));
    expect(out).toMatchObject({ name: 'foto.jpg', type: 'image/jpeg' });
    expect(out.size).toBeLessThan(1000);
  });

  it('gives a File with a new name and new type after conversion', async () => {
    const file = new File([avif as Uint8Array<ArrayBuffer>], 'min bild.avif', { type: 'image/avif' });
    const out = await prepareImage(file, jpegConverter());
    expect(out.name).toBe('min bild.jpg');
    expect(out.type).toBe('image/jpeg');
  });

  it('non-images are returned as the same object', async () => {
    const file = new File([enc('%PDF-1.4')], 'a.pdf', { type: 'application/pdf' });
    expect(await prepareImage(file, jpegConverter())).toBe(file);
  });
});

describe('isHeicFile / imageUploadErrorKey', () => {
  it('recognizes HEIC/HEIF by extension and MIME type, also -sequence', () => {
    expect(isHeicFile('IMG_1.HEIC')).toBe(true);
    expect(isHeicFile('a.heif')).toBe(true);
    expect(isHeicFile({ name: 'x', type: 'image/heic' })).toBe(true);
    expect(isHeicFile({ name: 'x', type: 'image/heif-sequence' })).toBe(true);
    expect(isHeicFile({ name: 'x', type: 'image/heic-sequence' })).toBe(true);
    expect(isHeicFile('a.tiff', 'image/tiff')).toBe(false);
    expect(isHeicFile({ name: 'a.avif', type: 'image/avif' })).toBe(false);
  });

  it('chooses the HEIC instruction only for HEIC/HEIF', () => {
    const unsupported = new ImageMetadataError('unsupported', 'x');
    expect(imageUploadErrorKey(unsupported, { name: 'a.heic', type: '' })).toBe('media.metadataUnsupportedHeic');
    expect(imageUploadErrorKey(unsupported, { name: 'a', type: 'image/heif' })).toBe('media.metadataUnsupportedHeic');
    expect(imageUploadErrorKey(unsupported, { name: 'a.tiff', type: 'image/tiff' })).toBe('media.metadataUnsupported');
    expect(imageUploadErrorKey(unsupported, { name: 'a.bmp', type: 'image/bmp' })).toBe('media.metadataUnsupported');
    expect(imageUploadErrorKey(new ImageMetadataError('invalid', 'x'), { name: 'a.heic' })).toBe('media.metadataFailed');
    expect(imageUploadErrorKey(new Error('x'), { name: 'a.heic' })).toBe('media.metadataFailed');
  });

  it('the keys exist in sv and en (with line breaks in the HEIC text)', () => {
    for (const lng of [sv, en]) {
      const media = (lng as { media: Record<string, string> }).media;
      expect(media.metadataUnsupportedHeic).toContain('\n');
      expect(media.metadataUnsupported).toBeTruthy();
    }
  });
});
