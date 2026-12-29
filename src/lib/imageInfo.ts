/**
 * Reads the pixel size of a JPEG, PNG or WebP from its header, without decoding the image.
 * Used to decide whether an image needs shrinking and whether the browser can take on decoding it.
 */
import { readExifOrientation } from './stripImageMetadata';

export type ImageKind = 'jpeg' | 'png' | 'webp';
/** Width and height as the image is shown, i.e. with the EXIF rotation applied. */
export type ImageInfo = { kind: ImageKind; width: number; height: number; animated: boolean };

function ascii(b: Uint8Array, at: number, len: number): string {
  return String.fromCharCode(...b.subarray(at, at + len));
}

/** Orientation 5-8 turns the image a quarter: what is stored as the width is shown as the height. */
function rotated(info: ImageInfo, orientation: number): ImageInfo {
  return orientation >= 5 ? { ...info, width: info.height, height: info.width } : info;
}

/** EXIF data with or without the "Exif\0\0" prefix that JPEG has. */
function orientationIn(exif: Uint8Array): number {
  return readExifOrientation(ascii(exif, 0, 6) === 'Exif\0\0' ? exif.subarray(6) : exif);
}

function jpegInfo(b: Uint8Array): ImageInfo | null {
  let i = 2;
  let orientation = 1;
  while (i + 9 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; } // padding
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null; // image data without a frame header
    // SOF0-15, except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const info: ImageInfo = { kind: 'jpeg', height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], animated: false };
      return rotated(info, orientation);
    }
    const end = i + 2 + ((b[i + 2] << 8) | b[i + 3]);
    if (marker === 0xe1 && orientation === 1) orientation = orientationIn(b.subarray(i + 4, end));
    i = end;
  }
  return null;
}

function pngInfo(b: Uint8Array): ImageInfo | null {
  if (b.length < 33 || ascii(b, 12, 4) !== 'IHDR') return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let animated = false;
  let orientation = 1;
  for (let i = 8; i + 12 <= b.length; i += 12 + dv.getUint32(i)) {
    const type = ascii(b, i + 4, 4);
    if (type === 'acTL') animated = true; // APNG; always before the image data
    if (type === 'eXIf') orientation = orientationIn(b.subarray(i + 8, i + 8 + dv.getUint32(i)));
    if (type === 'IDAT') break;
  }
  return rotated({ kind: 'png', width: dv.getUint32(16), height: dv.getUint32(20), animated }, orientation);
}

function webpInfo(b: Uint8Array): ImageInfo | null {
  if (b.length < 30) return null;
  const info = (width: number, height: number, animated = false): ImageInfo => ({ kind: 'webp', width, height, animated });
  const type = ascii(b, 12, 4);
  if (type === 'VP8X') {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let orientation = 1;
    for (let i = 12; i + 8 <= b.length;) {
      const length = dv.getUint32(i + 4, true);
      if (ascii(b, i, 4) === 'EXIF') orientation = orientationIn(b.subarray(i + 8, i + 8 + length));
      i += 8 + length + (length & 1);
    }
    const size = info(1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16)), (b[20] & 0x02) !== 0);
    return rotated(size, orientation);
  }
  if (type === 'VP8 ') return info((b[26] | (b[27] << 8)) & 0x3fff, (b[28] | (b[29] << 8)) & 0x3fff);
  if (type === 'VP8L') return info(1 + (b[21] | ((b[22] & 0x3f) << 8)), 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)));
  return null;
}

/** Null for everything that is not a readable JPEG, PNG or WebP (GIF, SVG, ICO, documents …). */
export function readImageInfo(b: Uint8Array): ImageInfo | null {
  let info: ImageInfo | null = null;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) info = jpegInfo(b);
  else if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') info = pngInfo(b);
  else if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') info = webpInfo(b);
  return info && info.width > 0 && info.height > 0 ? info : null;
}
