/** Image files with real headers and filler data, for tests that never decode the pixels. */
const enc = (s: string) => new TextEncoder().encode(s);

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

/** Minimal EXIF (big endian) with only the Orientation tag. */
function exif(orientation: number): Uint8Array {
  return new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
}

/** JPEG with a comment segment (`secret`) that the metadata stripping must remove. */
export function makeJpeg(width: number, height: number, { size = 0, secret = 'GPSSECRET', orientation = 1 } = {}): Uint8Array {
  const text = enc(secret);
  return join(
    new Uint8Array([0xff, 0xd8]),
    ...(orientation === 1 ? [] : [new Uint8Array([0xff, 0xe1, 0, 34, ...enc('Exif\0\0')]), exif(orientation)]),
    new Uint8Array([0xff, 0xfe, 0, text.length + 2]), text,
    new Uint8Array([0xff, 0xc0, 0, 11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]),
    new Uint8Array([0xff, 0xda, 0, 2]), new Uint8Array(size), new Uint8Array([0xff, 0xd9]),
  );
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length); // the checksum is left at 0: nothing here reads it
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(enc(type), 4);
  out.set(data, 8);
  return out;
}

export function makePng(width: number, height: number, { size = 0, animated = false, orientation = 1 } = {}): Uint8Array {
  const head = new Uint8Array(13);
  const dv = new DataView(head.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  head.set([8, 6], 8);
  return join(
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), pngChunk('IHDR', head),
    ...(animated ? [pngChunk('acTL', new Uint8Array(8))] : []),
    ...(orientation === 1 ? [] : [pngChunk('eXIf', exif(orientation))]),
    pngChunk('tEXt', enc('GPSSECRET')), pngChunk('IDAT', new Uint8Array(size)), pngChunk('IEND', new Uint8Array()),
  );
}

export function makeWebp(width: number, height: number, { size = 0, animated = false, orientation = 1 } = {}): Uint8Array {
  const w = width - 1, h = height - 1;
  const vp8x = new Uint8Array([
    ...enc('VP8X'), 10, 0, 0, 0, animated ? 0x02 : 0, 0, 0, 0,
    w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff,
  ]);
  const data = new Uint8Array(8 + size + (size & 1));
  data.set(enc('VP8 '));
  new DataView(data.buffer).setUint32(4, size, true);
  const out = join(enc('RIFF'), new Uint8Array(4), enc('WEBP'), vp8x, data,
    ...(orientation === 1 ? [] : [enc('EXIF'), new Uint8Array([26, 0, 0, 0]), exif(orientation)]));
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}
