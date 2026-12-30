import { Blob as NodeBlob } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  lessonInserts: [] as Record<string, unknown>[][],
  uploads: [] as { target: string; contentType?: string }[],
  courseInserts: [] as Record<string, unknown>[],
  captionsColumn: true,
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      let refused = false;
      const chain: Record<string, unknown> = {
        select: () => chain,
        range: () => Promise.resolve({ data: [], error: null }),
        insert: (rows: Record<string, unknown>[]) => {
          if (table === 'lessons') fake.lessonInserts.push(rows);
          if (table === 'courses') {
            const row = { ...(rows as unknown as Record<string, unknown>) };
            refused = !fake.captionsColumn && 'trailer_captions' in row;
            if (!refused) fake.courseInserts.push(row);
          }
          return chain;
        },
        single: () => Promise.resolve(refused ? { data: null, error: { code: 'PGRST204', message: '' } } : { data: { id: `${table}-id` }, error: null }),
      };
      return chain;
    },
    storage: {
      from: () => ({
        upload: (target: string, _bytes: unknown, opts: { contentType?: string }) => {
          // Like Supabase Storage with `upsert: false`: a path that is taken is refused.
          if (fake.uploads.some((u) => u.target === target)) return Promise.resolve({ error: new Error('Duplicate') });
          fake.uploads.push({ target, contentType: opts.contentType });
          return Promise.resolve({ error: null });
        },
        getPublicUrl: (target: string) => ({ data: { publicUrl: `https://x/${target}` } }),
        remove: () => Promise.resolve({ error: null }),
      }),
    },
  },
}));

import { sha256Hex } from './assets';
import { ImportError, importCourse, parseCourseFile } from './importer';
import { makeJpeg } from '../__fixtures__/images';
import { ImageMetadataError } from '../stripImageMetadata';
import { buildManifest } from './mapping';
import { packZip } from './zip';

beforeAll(() => {
  // jsdom lacks crypto.subtle.
  if (!globalThis.crypto?.subtle) vi.stubGlobal('crypto', webcrypto);
});

// Minimal valid PNG (signature, IHDR, IEND; CRC is not checked by the stripping).
const chunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), ...chunk('IEND', [])]);
const avif = new Uint8Array([0, 0, 0, 0x1c, ...[...'ftypavif'].map((c) => c.charCodeAt(0)), ...new Array(20).fill(0)]);

async function makeZip(over: { course?: unknown; manifest?: Record<string, unknown>; tamper?: boolean; asset?: Uint8Array; ext?: string } = {}) {
  const content = over.asset ?? png;
  const sha = await sha256Hex(content);
  const path = `assets/${sha}.${over.ext ?? 'png'}`;
  const course = over.course ?? {
    title: 'T', slug: 't', coverImage: `asset:${path}`,
    modules: [{ title: 'M', lessons: [{ title: 'L', slug: 'l', type: 'text', html: `<img src="asset:${path}">` }, { title: 'X', slug: 'x', type: 'enkat' }] }],
    nyttFalt: 1,
  };
  const manifest = { ...buildManifest({ [path]: { sha256: sha, size: content.byteLength, mime: 'image/png' } }, {}), ...over.manifest };
  const data = over.tamper ? new Uint8Array([9, 9, 9, 9, 9, 9, 9]) : content;
  return packZip({ 'manifest.json': manifest, 'course.json': course }, { [path]: data });
}

// jsdom's Blob lacks arrayBuffer(); browsers and Node have it.
const asFile = (z: Uint8Array) => new NodeBlob([z]) as unknown as Blob;

describe('parseCourseFile', () => {
  it('reads a valid file and reports unknown keys, unknown types and counts', async () => {
    const parsed = await parseCourseFile(asFile(await makeZip()));
    expect(parsed.doc.title).toBe('T');
    expect(parsed.unknownKeys).toEqual(['nyttFalt']);
    expect(parsed.skippedLessons).toEqual([{ moduleTitle: 'M', lessonTitle: 'X', type: 'enkat' }]);
    expect(parsed.counts).toEqual({ modules: 1, lessons: 2, assets: 1 });
    expect(parsed.missingAssets).toEqual([]);
  });

  it('converts AVIF images to JPEG and counts them as assets', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 2, 0xff, 0xd9]);
    const convert = vi.fn(async () => ({ bytes: jpeg, mime: 'image/jpeg' }));
    const parsed = await parseCourseFile(asFile(await makeZip({ asset: avif, ext: 'avif' })), convert);
    expect(convert).toHaveBeenCalledTimes(1);
    expect(parsed.unsupportedAssets).toEqual([]);
    expect(parsed.counts.assets).toBe(1);
    const [path] = Object.keys(parsed.convertedAssets);
    expect(path).toMatch(/\.avif$/);
    expect(parsed.convertedAssets[path]).toEqual({ ext: 'jpg', mime: 'image/jpeg' });
    expect(parsed.files[path]).toEqual(jpeg);
  });

  it('shrinks a large photo and records its format', async () => {
    const small = makeJpeg(2000, 1500);
    const convert = vi.fn(async () => ({ bytes: small, mime: 'image/jpeg' }));
    const zip = await makeZip({ asset: makeJpeg(4000, 3000, { size: 1024 * 1024 }), ext: 'jpg' });
    const parsed = await parseCourseFile(asFile(zip), convert);
    const [path] = Object.keys(parsed.convertedAssets);
    expect(parsed.convertedAssets[path]).toEqual({ ext: 'jpg', mime: 'image/jpeg' });
    expect(parsed.files[path].byteLength).toBeLessThan(1000);
    expect(parsed.missingAssets).toEqual([]);
  });

  it('omits AVIF images the browser cannot decode instead of aborting', async () => {
    const convert = async () => { throw new ImageMetadataError('unsupported'); };
    const parsed = await parseCourseFile(asFile(await makeZip({ asset: avif, ext: 'avif' })), convert);
    expect(parsed.unsupportedAssets).toHaveLength(1);
    expect(parsed.missingAssets).toEqual([]);
    expect(parsed.convertedAssets).toEqual({});
    expect(parsed.counts.assets).toBe(0);
  });

  it('updates name, MIME and size of a re-encoded attachment on import', async () => {
    fake.lessonInserts.length = 0;
    fake.uploads.length = 0;
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 2, 0xff, 0xd9]);
    const sha = await sha256Hex(avif);
    const path = `assets/${sha}.avif`;
    const course = {
      title: 'T', slug: 't',
      modules: [{ title: 'M', lessons: [{
        title: 'L', slug: 'l', type: 'text', html: '',
        attachments: [{ name: 'foto.avif', file: `asset:${path}`, mime: 'image/avif', size: avif.byteLength }],
      }] }],
    };
    const zip = await makeZip({ asset: avif, ext: 'avif', course });
    const parsed = await parseCourseFile(asFile(zip), async () => ({ bytes: jpeg, mime: 'image/jpeg' }));
    await importCourse(parsed);
    const [att] = (fake.lessonInserts[0][0].attachments as { name: string; url: string; mime: string; size: number }[]);
    expect(att).toMatchObject({ name: 'foto.jpg', mime: 'image/jpeg', size: jpeg.byteLength });
    expect(att.url).toMatch(/\.jpg$/);
    expect(fake.uploads[0].contentType).toBe('image/jpeg');
  });

  it('imports the captions of the trailer, and the course without them while the database lacks the column', async () => {
    const trailerCaptions = { lang: 'en', vtt: 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n' };
    const course = { title: 'T', slug: 't', trailerUrl: 'https://x.test/a.mp4', trailerCaptions, modules: [] };
    for (const column of [true, false]) {
      fake.captionsColumn = column;
      fake.courseInserts.length = 0;
      const result = await importCourse(await parseCourseFile(asFile(await makeZip({ course }))));
      expect(result.captionsLeftOut).toBe(!column);
      expect(fake.courseInserts).toHaveLength(1);
      expect(fake.courseInserts[0].trailer_captions).toEqual(column ? trailerCaptions : undefined);
    }
    fake.captionsColumn = true;
    await expect(parseCourseFile(asFile(await makeZip({ course: { ...course, trailerCaptions: { lang: 'en', vtt: '<script>' } } })))).rejects.toBeInstanceOf(ImportError);
  });

  it.each([
    ['the same content is uploaded once', false],
    ['different content gets names of their own', true],
  ])('two images that end up with the same name after shrinking: %s', async (_, different) => {
    fake.lessonInserts.length = 0;
    fake.uploads.length = 0;
    const big = makeJpeg(4000, 3000, { size: 1024 * 1024 });
    const files = { 'assets/x.jpg': big, 'assets/x.png': different ? makeJpeg(5000, 3000, { size: 1024 * 1024 }) : big };
    const assets: Record<string, { sha256: string; size: number; mime: string }> = {};
    for (const [path, bytes] of Object.entries(files)) {
      assets[path] = { sha256: await sha256Hex(bytes), size: bytes.byteLength, mime: 'image/jpeg' };
    }
    const course = {
      title: 'T', slug: 't',
      modules: [{ title: 'M', lessons: [{
        title: 'L', slug: 'l', type: 'text', html: '',
        attachments: Object.keys(files).map((path) => ({ name: path.slice(7), file: `asset:${path}`, mime: 'image/jpeg', size: 1 })),
      }] }],
    };
    const zip = packZip({ 'manifest.json': buildManifest(assets, {}), 'course.json': course }, files);
    let calls = 0;
    await importCourse(await parseCourseFile(asFile(zip), async () => (
      { bytes: makeJpeg(2000, different ? 1000 + calls++ : 1500), mime: 'image/jpeg' })));
    const urls = (fake.lessonInserts[0][0].attachments as { url: string }[]).map((a) => a.url);
    expect(fake.uploads).toHaveLength(different ? 2 : 1);
    expect(new Set(urls).size).toBe(different ? 2 : 1);
    expect(urls).toHaveLength(2);
    for (const url of urls) expect(fake.uploads.map((u) => `https://x/${u.target}`)).toContain(url);
  });

  it('stops a broken image (wrong content in .png)', async () => {
    const broken = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    await expect(parseCourseFile(asFile(await makeZip({ asset: broken })))).rejects.toMatchObject({ code: 'bad_image' });
  });

  it('stops files with a higher format version than the installation', async () => {
    await expect(parseCourseFile(asFile(await makeZip({ manifest: { version: 99 } })))).rejects.toMatchObject({ code: 'newer_version' });
  });

  it('stops a wrong checksum', async () => {
    await expect(parseCourseFile(asFile(await makeZip({ tamper: true })))).rejects.toMatchObject({ code: 'checksum' });
  });

  it('stops a zip with a ../ path before unpacking', async () => {
    const evil = zipSync({ 'manifest.json': strToU8('{}'), 'course.json': strToU8('{}'), '../evil.png': png });
    await expect(parseCourseFile(asFile(evil))).rejects.toMatchObject({ code: 'unsafe_path' });
  });

  it('stops disallowed file types (svg)', async () => {
    const evil = zipSync({ 'manifest.json': strToU8('{}'), 'course.json': strToU8('{}'), 'assets/x.svg': strToU8('<svg onload=alert(1)>') });
    await expect(parseCourseFile(asFile(evil))).rejects.toBeInstanceOf(ImportError);
  });

  it('exports with the neutral format name and reads the old one', async () => {
    expect(buildManifest({}, {}).format).toBe('course-package');
    const parsed = await parseCourseFile(asFile(await makeZip({ manifest: { format: 'jensm-course' } })));
    expect(parsed.doc.title).toBe('T');
  });

  it('rejects files that are not zip and the wrong format', async () => {
    await expect(parseCourseFile(new NodeBlob(['hej']) as unknown as Blob)).rejects.toMatchObject({ code: 'not_zip' });
    await expect(parseCourseFile(asFile(await makeZip({ manifest: { format: 'annat' } })))).rejects.toMatchObject({ code: 'bad_manifest' });
  });

  it('rejects an invalid course (javascript: URL)', async () => {
    const course = { title: 'T', slug: 't', modules: [{ title: 'M', lessons: [{ title: 'L', slug: 'l', type: 'video', videoUrl: 'javascript:alert(1)' }] }] };
    await expect(parseCourseFile(asFile(await makeZip({ course })))).rejects.toMatchObject({ code: 'bad_course' });
  });

  it('a missing asset is reported, the import can continue', async () => {
    const course = { title: 'T', slug: 't', coverImage: 'asset:assets/saknas.png', modules: [] };
    const parsed = await parseCourseFile(asFile(await makeZip({ course })));
    expect(parsed.missingAssets).toEqual(['asset:assets/saknas.png']);
  });
});
