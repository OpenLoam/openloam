import { describe, expect, it } from 'vitest';
import {
  ImageMetadataError,
  readExifOrientation,
  stripImageMetadata,
  stripImageMetadataBytes,
} from './stripImageMetadata';

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...p: Uint8Array[]) => {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let a = 0;
  for (const x of p) { o.set(x, a); a += x.length; }
  return o;
};
const has = (b: Uint8Array, s: string | Uint8Array) => {
  const n = typeof s === 'string' ? enc(s) : s;
  outer: for (let i = 0; i + n.length <= b.length; i++) {
    for (let j = 0; j < n.length; j++) if (b[i + j] !== n[j]) continue outer;
    return true;
  }
  return false;
};

/** TIFF (little endian) with Orientation + GPS IFD pointer + GPS IFD with "GPSMARK". */
function exifTiff(orientation: number): Uint8Array {
  const t = new Uint8Array(80);
  const dv = new DataView(t.buffer);
  t.set([0x49, 0x49], 0);
  dv.setUint16(2, 42, true);
  dv.setUint32(4, 8, true);
  dv.setUint16(8, 2, true);
  // Orientation
  dv.setUint16(10, 0x0112, true); dv.setUint16(12, 3, true); dv.setUint32(14, 1, true); dv.setUint16(18, orientation, true);
  // GPS IFD pointer
  dv.setUint16(22, 0x8825, true); dv.setUint16(24, 4, true); dv.setUint32(26, 1, true); dv.setUint32(30, 40, true);
  dv.setUint32(34, 0, true);
  dv.setUint16(40, 1, true);
  dv.setUint16(42, 0x0001, true); dv.setUint16(44, 2, true); dv.setUint32(46, 8, true); dv.setUint32(50, 60, true);
  t.set(enc('GPSMARK\0'), 60);
  return t;
}
const exifPayload = (o: number) => cat(enc('Exif\0\0'), exifTiff(o));

function jpegSeg(marker: number, data: Uint8Array) {
  const len = data.length + 2;
  return cat(new Uint8Array([0xff, marker, len >> 8, len & 0xff]), data);
}
const SCAN = new Uint8Array([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]); // with stuffing + RST
function makeJpeg(orientation: number, opts: { trailing?: boolean } = {}) {
  return cat(
    new Uint8Array([0xff, 0xd8]),
    jpegSeg(0xe0, enc('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
    jpegSeg(0xe1, exifPayload(orientation)),
    jpegSeg(0xe1, enc('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>XMPNAME</x:xmpmeta>')),
    jpegSeg(0xed, enc('Photoshop 3.0\0IPTCNAME')),
    jpegSeg(0xfe, enc('COMMENTTEXT')),
    jpegSeg(0xe2, enc('ICC_PROFILE\0\x01\x01PROFILEDATA')),
    jpegSeg(0xdb, new Uint8Array(65).fill(7)),
    jpegSeg(0xc0, new Uint8Array([8, 0, 1, 0, 1, 1, 1, 0x11, 0])),
    jpegSeg(0xda, new Uint8Array([1, 1, 0, 0, 0x3f, 0])),
    SCAN,
    new Uint8Array([0xff, 0xd9]),
    opts.trailing ? enc('TRAILERGPS') : new Uint8Array(),
  );
}

describe('JPEG', () => {
  it('removes EXIF/GPS, XMP, IPTC and comment; keeps image data and ICC', () => {
    const out = stripImageMetadataBytes(makeJpeg(1), 'a.jpg', 'image/jpeg');
    for (const s of ['GPSMARK', 'XMPNAME', 'IPTCNAME', 'COMMENTTEXT', 'Exif']) expect(has(out, s)).toBe(false);
    expect(has(out, 'JFIF')).toBe(true);
    expect(has(out, 'PROFILEDATA')).toBe(true);
    expect(has(out, SCAN)).toBe(true);
    expect([out[0], out[1]]).toEqual([0xff, 0xd8]);
    expect([out[out.length - 2], out[out.length - 1]]).toEqual([0xff, 0xd9]);
    expect(out.length).toBeLessThan(makeJpeg(1).length);
  });

  it('preserves the orientation in a minimal EXIF without GPS, after JFIF', () => {
    for (const o of [2, 3, 6, 8]) {
      const out = stripImageMetadataBytes(makeJpeg(o), 'a.jpg', 'image/jpeg');
      expect(has(out, 'GPSMARK')).toBe(false);
      // APP0 first, then APP1
      expect(out[3]).toBe(0xe0);
      const app1 = out.indexOf(0xe1, 4);
      expect(app1).toBeGreaterThan(0);
      const idx = (() => { for (let i = 2; i < out.length - 6; i++) if (out[i] === 0xff && out[i + 1] === 0xe1) return i; return -1; })();
      const seg = out.subarray(idx + 4, idx + 2 + ((out[idx + 2] << 8) | out[idx + 3]));
      expect(readExifOrientation(seg.subarray(6))).toBe(o);
      expect(seg.length).toBe(6 + 26);
    }
  });

  it('discards data after EOI', () => {
    const out = stripImageMetadataBytes(makeJpeg(1, { trailing: true }), 'a.jpg', 'image/jpeg');
    expect(has(out, 'TRAILERGPS')).toBe(false);
  });

  it('is idempotent', () => {
    const once = stripImageMetadataBytes(makeJpeg(6), 'a.jpg', 'image/jpeg');
    expect(stripImageMetadataBytes(once, 'a.jpg', 'image/jpeg')).toEqual(once);
  });

  it('broken JPEG gives an error, not a silent pass-through', () => {
    const broken = makeJpeg(1).subarray(0, 40);
    expect(() => stripImageMetadataBytes(broken, 'a.jpg', 'image/jpeg')).toThrow(ImageMetadataError);
  });
});

function pngChunks(b: Uint8Array) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const res: { type: string; data: Uint8Array }[] = [];
  let i = 8;
  while (i < b.length) {
    const len = dv.getUint32(i);
    res.push({ type: new TextDecoder().decode(b.subarray(i + 4, i + 8)), data: b.subarray(i + 8, i + 8 + len) });
    i += 12 + len;
  }
  return res;
}
function mkChunk(type: string, data: Uint8Array) {
  // CRC is computed by the test via the same algorithm (independent implementation)
  const body = cat(enc(type), data);
  let c = 0xffffffff;
  for (const x of body) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); out.set(body, 4); dv.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}
function makePng(orientation: number) {
  return cat(
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    mkChunk('IHDR', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
    mkChunk('tEXt', enc('Author\0SECRETNAME')),
    mkChunk('eXIf', exifTiff(orientation)),
    mkChunk('iTXt', enc('XML:com.adobe.xmp\0\0\0\0\0XMPSECRET')),
    mkChunk('zTXt', enc('k\0\0ZSECRET')),
    mkChunk('tIME', new Uint8Array(7)),
    mkChunk('pHYs', new Uint8Array(9)),
    mkChunk('IDAT', enc('PIXELDATA')),
    mkChunk('IEND', new Uint8Array()),
  );
}

describe('PNG', () => {
  it('removes text chunks, eXIf and tIME; keeps other chunks untouched', () => {
    const src = makePng(1);
    const out = stripImageMetadataBytes(src, 'a.png', 'image/png');
    expect(pngChunks(out).map((c) => c.type)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
    for (const s of ['SECRETNAME', 'XMPSECRET', 'ZSECRET', 'GPSMARK']) expect(has(out, s)).toBe(false);
    expect(has(out, 'PIXELDATA')).toBe(true);
  });

  it('preserves orientation in a minimal eXIf with a valid CRC', () => {
    const out = stripImageMetadataBytes(makePng(6), 'a.png', 'image/png');
    const chunks = pngChunks(out);
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'eXIf', 'pHYs', 'IDAT', 'IEND']);
    expect(readExifOrientation(chunks[1].data)).toBe(6);
    expect(has(out, 'GPSMARK')).toBe(false);
    // the CRC for eXIf matches the test's own implementation
    expect(out).toEqual(cat(out.subarray(0, 8), mkChunk('IHDR', chunks[0].data), mkChunk('eXIf', chunks[1].data), mkChunk('pHYs', chunks[2].data), mkChunk('IDAT', chunks[3].data), mkChunk('IEND', new Uint8Array())));
  });
});

function riffChunk(type: string, data: Uint8Array) {
  const pad = data.length & 1;
  const o = new Uint8Array(8 + data.length + pad);
  o.set(enc(type), 0);
  new DataView(o.buffer).setUint32(4, data.length, true);
  o.set(data, 8);
  return o;
}
function riff(...chunks: Uint8Array[]) {
  const body = cat(...chunks);
  const h = new Uint8Array(12);
  h.set(enc('RIFF'), 0); h.set(enc('WEBP'), 8);
  new DataView(h.buffer).setUint32(4, 4 + body.length, true);
  return cat(h, body);
}
function webpChunks(b: Uint8Array) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const res: { type: string; data: Uint8Array }[] = [];
  let i = 12;
  while (i < b.length) {
    const len = dv.getUint32(i + 4, true);
    res.push({ type: new TextDecoder().decode(b.subarray(i, i + 4)), data: b.subarray(i + 8, i + 8 + len) });
    i += 8 + len + (len & 1);
  }
  return res;
}
function makeWebp(orientation: number, animated = false) {
  const flags = 0x08 | 0x04 | (animated ? 0x02 : 0) | 0x10;
  return riff(
    riffChunk('VP8X', new Uint8Array([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
    ...(animated ? [riffChunk('ANIM', new Uint8Array(6)), riffChunk('ANMF', enc('FRAMEDATA!'))] : [riffChunk('VP8L', enc('PIXELS'))]),
    riffChunk('EXIF', exifPayload(orientation)),
    riffChunk('XMP ', enc('<x:xmpmeta>XMPSECRET</x:xmpmeta>')),
  );
}

describe('WebP', () => {
  it('removes EXIF/XMP, fixes RIFF size and VP8X flags', () => {
    const out = stripImageMetadataBytes(makeWebp(1), 'a.webp', 'image/webp');
    expect(webpChunks(out).map((c) => c.type)).toEqual(['VP8X', 'VP8L']);
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
    expect(out[20] & (0x08 | 0x04)).toBe(0);
    expect(out[20] & 0x10).toBe(0x10); // alpha remaining
    expect(has(out, 'GPSMARK') || has(out, 'XMPSECRET')).toBe(false);
    expect(has(out, 'PIXELS')).toBe(true);
  });

  it('preserves orientation in a minimal EXIF chunk', () => {
    const out = stripImageMetadataBytes(makeWebp(8), 'a.webp', 'image/webp');
    const chunks = webpChunks(out);
    expect(chunks.map((c) => c.type)).toEqual(['VP8X', 'VP8L', 'EXIF']);
    expect(readExifOrientation(chunks[2].data)).toBe(8);
    expect(out[20] & 0x08).toBe(0x08);
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
    expect(has(out, 'GPSMARK')).toBe(false);
  });

  it('animated WebP stays animated', () => {
    const out = stripImageMetadataBytes(makeWebp(1, true), 'a.webp', 'image/webp');
    expect(webpChunks(out).map((c) => c.type)).toEqual(['VP8X', 'ANIM', 'ANMF']);
    expect(out[20] & 0x02).toBe(0x02);
    expect(has(out, 'FRAMEDATA!')).toBe(true);
  });

  it('an odd last chunk without padding gives an even RIFF size when EXIF is added', () => {
    // Build a file where the last chunk (VP8L) has an odd length and lacks a padding byte, with EXIF before it.
    const vp8x = riffChunk('VP8X', new Uint8Array([0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const odd = riffChunk('VP8L', enc('ODD')).subarray(0, 8 + 3); // without padding
    const exif = riffChunk('EXIF', exifPayload(8));
    const body = cat(vp8x, exif, odd);
    const h = new Uint8Array(12);
    h.set(enc('RIFF'), 0); h.set(enc('WEBP'), 8);
    new DataView(h.buffer).setUint32(4, 4 + body.length, true);
    const out = stripImageMetadataBytes(cat(h, body), 'a.webp', 'image/webp');
    const dv = new DataView(out.buffer);
    expect(dv.getUint32(4, true)).toBe(out.length - 8);
    expect(out.length % 2).toBe(0);
    expect(webpChunks(out).map((c) => c.type)).toEqual(['VP8X', 'VP8L', 'EXIF']);
    // the EXIF chunk starts at an even offset
    let at = 12;
    for (const c of webpChunks(out)) { expect(at % 2).toBe(0); at += 8 + c.data.length + (c.data.length & 1); }
  });

  it('a simple WebP without VP8X is in practice left untouched', () => {
    const simple = riff(riffChunk('VP8L', enc('PIXELS')));
    expect(stripImageMetadataBytes(simple, 'a.webp', 'image/webp')).toEqual(simple);
  });
});

describe('other formats', () => {
  it('GIF and non-images are returned unchanged', () => {
    const gif = cat(enc('GIF89a'), new Uint8Array(20));
    expect(stripImageMetadataBytes(gif, 'a.gif', 'image/gif')).toBe(gif);
    const pdf = enc('%PDF-1.4 GPSMARK');
    expect(stripImageMetadataBytes(pdf, 'a.pdf', 'application/pdf')).toBe(pdf);
  });

  it('AVIF/HEIC are refused with a clear code', () => {
    const avif = cat(new Uint8Array([0, 0, 0, 0x1c]), enc('ftypavif'), new Uint8Array(20));
    expect(() => stripImageMetadataBytes(avif, 'a.avif', 'image/avif')).toThrowError(expect.objectContaining({ code: 'unsupported' }));
    expect(() => stripImageMetadataBytes(avif, 'a.heic', '')).toThrow(ImageMetadataError);
  });

  it('audio in an MP4 container (m4a) is let through', () => {
    const m4a = cat(new Uint8Array([0, 0, 0, 0x1c]), enc('ftypM4A '), new Uint8Array(20));
    expect(stripImageMetadataBytes(m4a, 'a.m4a', 'audio/mp4')).toBe(m4a);
  });

  it('unknown image formats (TIFF, BMP) give unsupported, not invalid', () => {
    const tiff = cat(new Uint8Array([0x49, 0x49, 0x2a, 0]), new Uint8Array(20));
    expect(() => stripImageMetadataBytes(tiff, 'a.tiff', 'image/tiff')).toThrowError(expect.objectContaining({ code: 'unsupported' }));
    expect(() => stripImageMetadataBytes(enc('BM......'), 'a.bmp', 'image/bmp')).toThrowError(expect.objectContaining({ code: 'unsupported' }));
  });

  it('a file that pretends to be an image but is not gives an error', () => {
    expect(() => stripImageMetadataBytes(enc('hello world, not an image'), 'a.jpg', 'image/jpeg')).toThrowError(expect.objectContaining({ code: 'invalid' }));
  });

  it('stripImageMetadata(File) keeps name and type', async () => {
    const f = new File([makeJpeg(1)], 'bild.jpg', { type: 'image/jpeg' });
    const out = await stripImageMetadata(f);
    expect(out.name).toBe('bild.jpg');
    expect(out.type).toBe('image/jpeg');
    expect(out.size).toBeLessThan(f.size);
    const pdf = new File([enc('%PDF')], 'a.pdf', { type: 'application/pdf' });
    expect(await stripImageMetadata(pdf)).toBe(pdf);
  });
});
