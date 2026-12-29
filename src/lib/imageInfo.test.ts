import { describe, expect, it } from 'vitest';
import { readImageInfo } from './imageInfo';
import { makeJpeg, makePng, makeWebp } from './__fixtures__/images';

const enc = (s: string) => new TextEncoder().encode(s);

describe('readImageInfo', () => {
  it('reads the size of JPEG, PNG and WebP', () => {
    expect(readImageInfo(makeJpeg(4032, 3024))).toEqual({ kind: 'jpeg', width: 4032, height: 3024, animated: false });
    expect(readImageInfo(makePng(3000, 2000))).toEqual({ kind: 'png', width: 3000, height: 2000, animated: false });
    expect(readImageInfo(makeWebp(2500, 1200))).toEqual({ kind: 'webp', width: 2500, height: 1200, animated: false });
  });

  it('reads the simple WebP formats', () => {
    const lossy = new Uint8Array(30);
    lossy.set(enc('RIFF')); lossy.set(enc('WEBPVP8 '), 8); lossy.set([0xb8, 0x0b, 0xd0, 0x07], 26);
    expect(readImageInfo(lossy)).toMatchObject({ width: 3000, height: 2000 });
    const lossless = new Uint8Array(30);
    const bits = (3000 - 1) | ((2000 - 1) << 14);
    lossless.set(enc('RIFF')); lossless.set(enc('WEBPVP8L'), 8);
    lossless.set([0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff], 20);
    expect(readImageInfo(lossless)).toMatchObject({ width: 3000, height: 2000 });
  });

  it('recognises animated PNG and WebP', () => {
    expect(readImageInfo(makePng(10, 10, { animated: true }))?.animated).toBe(true);
    expect(readImageInfo(makeWebp(10, 10, { animated: true }))?.animated).toBe(true);
  });

  it('gives the size as shown when EXIF turns the image a quarter', () => {
    for (const make of [makeJpeg, makePng, makeWebp]) {
      expect(readImageInfo(make(4000, 3000, { orientation: 6 }))).toMatchObject({ width: 3000, height: 4000 });
      expect(readImageInfo(make(4000, 3000, { orientation: 3 }))).toMatchObject({ width: 4000, height: 3000 });
    }
  });

  it('gives null for other files and broken headers', () => {
    expect(readImageInfo(enc('GIF89a..............'))).toBeNull();
    expect(readImageInfo(enc('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(readImageInfo(new Uint8Array([0, 0, 1, 0, 1, 0]))).toBeNull(); // ICO
    expect(readImageInfo(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(readImageInfo(makePng(10, 10).subarray(0, 20))).toBeNull();
    expect(readImageInfo(new Uint8Array())).toBeNull();
  });
});
