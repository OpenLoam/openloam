import { Blob as NodeBlob } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import {
  PDF, PNG, canvasLike, manifest, doctypeInLink, doctypeInManifest, evilHtml, evilWeblink, moodleLike, notACartridge, zipOf, zipSlip,
} from '../__fixtures__/cartridges';
import { ASSET_REF_REGEX, collectAssetRefs, sha256Hex } from '../assets';
import { ImportError } from '../importer';
import { ImageMetadataError } from '../../stripImageMetadata';
import { unzipSync, zipSync } from 'fflate';
import { parsePackageFile } from '../packageImport';
import { COURSE_SCHEMAS, type CourseDoc } from '../schema';
import { buildCartridge, packCartridge } from './build';
import { isSafeCartridgePath } from '../zip';
import { parseCartridgeBytes, resolvePackagePath } from './import';
import { defaultImportLanguage, withCourseLanguage } from '../language';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) vi.stubGlobal('crypto', webcrypto);
});

const asFile = (z: Uint8Array, name = 'x.imscc') => Object.assign(new NodeBlob([z]) as unknown as Blob, { name }) as File;
const parse = (z: Uint8Array, name?: string) => parsePackageFile(asFile(z, name));
const codes = (p: Awaited<ReturnType<typeof parse>>) => p.cartridge!.warnings.map((w) => w.code);
const allLessons = (p: Awaited<ReturnType<typeof parse>>) => p.doc.modules.flatMap((m) => m.lessons);
const lesson = (p: Awaited<ReturnType<typeof parse>>, title: string) => allLessons(p).find((l) => l.title === title)!;

describe('Canvas-like packages', () => {
  it('maps modules, pages, links, quizzes and files', async () => {
    const p = await parse(canvasLike());
    expect(p.doc.title).toBe('Canvas course');
    expect(p.doc.language).toBe('en');
    expect(p.doc.pricing.isFree).toBe(true);
    expect(p.doc.modules.map((m) => m.title)).toEqual(['Week 1', 'Week 2']);
    expect(p.doc.modules[0].lessons.map((l) => l.title)).toEqual([
      'Intro page', 'Read more', 'Tool', 'Discuss', 'Quiz 1', 'Syllabus', 'Nested page',
    ]);
    expect(p.counts).toEqual({ modules: 2, lessons: 7, assets: 2 });
  });

  it('resolves $IMS-CC-FILEBASE$ to assets, removes unknown references and the heading', async () => {
    const p = await parse(canvasLike());
    const html = lesson(p, 'Intro page').html!;
    const shaPng = await sha256Hex(PNG);
    const shaPdf = await sha256Hex(PDF);
    expect(html).toContain(`asset:assets/${shaPng}.png`);
    expect(html).toContain(`asset:assets/${shaPdf}.pdf`);
    expect(html).not.toContain('IMS-CC-FILEBASE');
    expect(html).not.toContain('WIKI_REFERENCE');
    expect(html).toContain('Other page'); // the text remains when the link is removed
    expect(html).toContain('https://example.com/ok');
    expect(html).not.toContain('<h1>');
    expect(Object.keys(p.files).sort()).toEqual([`assets/${shaPng}.png`, `assets/${shaPdf}.pdf`].sort());
    expect(collectAssetRefs(p.doc).sort()).toEqual([`asset:assets/${shaPng}.png`, `asset:assets/${shaPdf}.pdf`].sort());
    expect(p.missingAssets).toEqual([]);
  });

  it('web links and LTI become links in text, never embeds', async () => {
    const p = await parse(canvasLike());
    expect(lesson(p, 'Read more').html).toContain('href="https://example.org/read"');
    expect(lesson(p, 'Tool').html).toContain('href="https://tool.example.com/launch"');
    for (const l of allLessons(p)) {
      expect(l.html ?? '').not.toContain('<iframe');
      expect(l.type).not.toBe('video');
    }
    expect(codes(p)).toContain('lti_link');
  });

  it('discussion becomes a text lesson with a warning', async () => {
    const p = await parse(canvasLike());
    expect(lesson(p, 'Discuss').html).toContain('What do you think?');
    expect(codes(p)).toContain('discussion_as_text');
  });

  it('quiz: multiple choice with one correct answer is imported, other question types are skipped with a warning', async () => {
    const p = await parse(canvasLike());
    const quiz = lesson(p, 'Quiz 1');
    expect(quiz.type).toBe('quiz');
    expect(quiz.quiz!.questions).toHaveLength(1);
    const q = quiz.quiz!.questions[0];
    expect(q.question).toBe('What is 2+2?');
    expect(q.question).not.toContain('alert');
    expect(q.options).toEqual(['3', '4']);
    expect(q.correctIndex).toBe(1);
    expect(q.explanation).toBe('Four, obviously.');
    const w = p.cartridge!.warnings.find((x) => x.code === 'unsupported_question')!;
    expect(w.count).toBe(2);
  });

  it('unknown resource type warns and never becomes a silent text lesson', async () => {
    const p = await parse(canvasLike());
    expect(allLessons(p).find((l) => l.title === 'Mystery')).toBeUndefined();
    const w = p.cartridge!.warnings.find((x) => x.code === 'unknown_resource')!;
    expect(w.details[0]).toContain('something/odd_v9');
    expect(codes(p)).toContain('nested_flattened');
  });

  it('the document passes the course schema and the import path\'s checks', async () => {
    const p = await parse(canvasLike());
    expect(COURSE_SCHEMAS[1].safeParse(p.doc).success).toBe(true);
    expect(p.skippedLessons).toEqual([]);
  });
});

describe('Moodle-like packages', () => {
  it('reads section, page with relative image, weblink 1p3 and quiz with cc_profile', async () => {
    const p = await parse(moodleLike(), 'moodle.imscc');
    expect(p.doc.title).toBe('Moodle course');
    expect(p.doc.modules.map((m) => m.title)).toEqual(['Topic 1']);
    const page = lesson(p, 'Page one');
    const sha = await sha256Hex(PNG);
    expect(page.html).toContain('Moodle text');
    expect(page.html).toContain(`asset:assets/${sha}.png`);
    expect(lesson(p, 'A link').html).toContain('https://example.net/');
    const q = lesson(p, 'Moodle quiz').quiz!.questions[0];
    expect(q).toMatchObject({ question: 'Capital of Sweden?', options: ['Stockholm', 'Oslo', 'Berlin'], correctIndex: 0 });
    expect(codes(p)).toEqual([]);
  });

  it('an ordinary .kurs.zip is still handled by the same path (no CC info)', async () => {
    const z = zipOf({ 'manifest.json': '{}', 'course.json': '{}' });
    await expect(parse(z, 'a.zip')).rejects.toMatchObject({ code: 'bad_manifest' });
  });
});

describe('round trip: export → import', () => {
  it('gives the same modules, lesson titles, text and quiz questions', async () => {
    const sha = await sha256Hex(PNG);
    const png = `assets/${sha}.png`;
    const doc: CourseDoc = COURSE_SCHEMAS[1].parse({
      title: 'Rundresa & co',
      slug: 'rundresa',
      language: 'sv',
      description: 'Första stycket\n\nAndra stycket',
      coverImage: `asset:${png}`,
      trailerUrl: 'https://youtu.be/abc',
      modules: [
        {
          title: 'Modul ett',
          lessons: [
            { title: 'Text', slug: 'text', type: 'text', html: `<p>Hej <b>du</b></p><p><img src="asset:${png}"></p>` },
            { title: 'Video', slug: 'video', type: 'video', videoUrl: 'https://vimeo.com/1' },
            {
              title: 'Quiz', slug: 'quiz', type: 'quiz',
              quiz: { questions: [
                { question: 'Fråga ett?', options: ['A & B', 'C', 'D'], correctIndex: 2, explanation: 'Därför' },
                { question: 'Fråga två?', options: ['Ja', 'Nej'], correctIndex: 0, explanation: '' },
              ] },
            },
          ],
        },
        { title: 'Modul två', lessons: [{ title: 'Sista', slug: 'sista', type: 'text', html: '<p>Slut</p>' }] },
      ],
    });
    const pkg = buildCartridge({ doc, assets: { [png]: PNG } });
    const p = await parse(packCartridge(pkg), 'rundresa.imscc');

    expect(p.doc.title).toBe('Rundresa & co');
    expect(p.doc.language).toBe('sv');
    expect(p.doc.description).toBe('Första stycket\n\nAndra stycket');
    expect(p.doc.trailerUrl).toBe('https://youtu.be/abc');
    expect(p.doc.coverImage).toBe(`asset:${png}`);
    expect(p.doc.modules.map((m) => m.title)).toEqual(['Modul ett', 'Modul två']);
    expect(p.doc.modules[0].lessons.map((l) => l.title)).toEqual(['Text', 'Video', 'Quiz']);
    expect(lesson(p, 'Text').html).toContain('<b>du</b>');
    expect(lesson(p, 'Text').html).toContain(`asset:${png}`);
    expect(lesson(p, 'Video').html).toContain('https://vimeo.com/1'); // link, not embed
    expect(lesson(p, 'Quiz').quiz!.questions).toEqual([
      { question: 'Fråga ett?', options: ['A & B', 'C', 'D'], correctIndex: 2, explanation: 'Därför' },
      { question: 'Fråga två?', options: ['Ja', 'Nej'], correctIndex: 0, explanation: '' },
    ]);
    expect(lesson(p, 'Sista').html).toBe('<p>Slut</p>');
    expect(p.counts.assets).toBe(1);
    expect(p.cartridge!.warnings).toEqual([]);
  });
});

describe('Common Cartridge 1.1', () => {
  it('round trip export 1.1 → import: structure, quiz and no warnings', async () => {
    const doc = COURSE_SCHEMAS[1].parse({
      title: 'Moodle-kurs', slug: 'moodle-kurs', language: 'sv',
      modules: [{
        title: 'Modul ett', slug: 'modul-ett',
        lessons: [
          { title: 'Text', slug: 'text', type: 'text', html: '<p>Hej</p>' },
          { title: 'Video', slug: 'video', type: 'video', videoUrl: 'https://vimeo.com/1' },
          { title: 'Quiz', slug: 'quiz', type: 'quiz', quiz: { questions: [{ question: 'Q?', options: ['A', 'B'], correctIndex: 1, explanation: '' }] } },
        ],
      }],
    }) as CourseDoc;
    const p = await parse(packCartridge(buildCartridge({ doc, assets: {}, version: '1.1' })), 'moodle.imscc');
    expect(p.cartridge!.version).toBe('1.1.0');
    expect(p.cartridge!.warnings).toEqual([]);
    expect(p.doc.modules[0].lessons.map((l) => l.title)).toEqual(['Text', 'Video', 'Quiz']);
    expect(lesson(p, 'Video').html).toContain('https://vimeo.com/1');
    expect(lesson(p, 'Quiz').quiz!.questions[0]).toMatchObject({ question: 'Q?', options: ['A', 'B'], correctIndex: 1 });
  });

  it('fixture in 1.1 (imswl_xmlv1p1, imscc_xmlv1p1/assessment) is read without a version warning', async () => {
    const p = await parse(canvasLike());
    expect(p.cartridge!.version).toBe('1.1.0');
    expect(codes(p)).not.toContain('untested_version');
    expect(allLessons(p).some((l) => l.type === 'quiz' && (l.quiz?.questions.length ?? 0) > 0)).toBe(true);
    expect(allLessons(p).some((l) => (l.html ?? '').includes('https://example.org/read'))).toBe(true);
  });
});

describe('security', () => {
  it('stops zip-slip before unpacking', async () => {
    await expect(parse(zipSlip())).rejects.toMatchObject({ code: 'unsafe_path' });
  });

  it('removes scripts, event handlers, javascript: links, iframes and unsafe references', async () => {
    const p = await parse(evilHtml());
    const html = lesson(p, 'Evil page').html!;
    expect(html).toContain('safe text');
    for (const bad of ['<script', 'onerror', 'javascript:', 'JaVaScRiPt', '<iframe', 'passwd', 'art.svg', 'run.js', 'data:image', 'alert(']) {
      expect(html.toLowerCase()).not.toContain(bad.toLowerCase());
    }
    // the raw-html block's encoded copy is also sanitized
    const m = /data-html="([^"]+)"/.exec(html);
    if (m) expect(decodeURIComponent(atob(m[1]))).not.toContain('onerror');
    expect(Object.keys(p.files)).toEqual([]); // svg/js never become assets
    expect(codes(p)).toEqual(expect.arrayContaining(['active_content_removed', 'unsafe_ref']));
  });

  it('javascript: and data: URLs in web link and LTI are rejected', async () => {
    const p = await parse(evilWeblink());
    expect(allLessons(p).map((l) => l.title)).toEqual(['Good link']);
    expect(p.cartridge!.warnings.find((w) => w.code === 'unsafe_url')!.count).toBe(2);
  });

  it('XML with DOCTYPE/entities is not parsed: skipped (link file) or rejected (manifest)', async () => {
    const p = await parse(doctypeInLink());
    expect(allLessons(p).map((l) => l.title)).toEqual(['Fine page']);
    expect(codes(p)).toContain('bad_xml_skipped');
    await expect(parse(doctypeInManifest())).rejects.toMatchObject({ code: 'bad_cartridge' });
  });

  it('rejects a zip without a CC manifest and packages that are not Common Cartridge', async () => {
    await expect(parse(zipOf({ 'foo.txt': 'x' }), 'a.imscc')).rejects.toMatchObject({ code: 'not_cartridge' });
    await expect(parse(notACartridge())).rejects.toBeInstanceOf(ImportError);
  });

  it('path rules', () => {
    for (const bad of ['../x', 'a/../b', '/abs', 'a\\b', 'C:/x', 'a//b', './x', '']) expect(isSafeCartridgePath(bad)).toBe(false);
    for (const good of ['imsmanifest.xml', 'web_resources/Uploaded Media/a b.png']) expect(isSafeCartridgePath(good)).toBe(true);
    expect(resolvePackagePath('pages', '../assets/a.png')).toBe('assets/a.png');
    expect(resolvePackagePath('pages', '../../x.png')).toBeNull();
    expect(resolvePackagePath('', '/x.png')).toBeNull();
    expect(resolvePackagePath('a', 'https://x/y')).toBeNull();
    expect(resolvePackagePath('a', 'b%20c.png?x=1#h')).toBe('a/b c.png');
  });

  it('asset references match only what the import path expects', async () => {
    const p = await parse(canvasLike());
    for (const ref of collectAssetRefs(p.doc)) expect(ref.match(ASSET_REF_REGEX)?.[0]).toBe(ref);
  });
});

describe('robustness', () => {
  const org = (items: string) => `<item identifier="root">${items}</item>`;
  const pkgOf = (items: string, resources: string, extra: Record<string, string> = {}) =>
    zipOf({ 'imsmanifest.xml': manifest({ org: org(items), resources }), ...extra });

  it('truncates modules and loose lessons at the limits with a warning', async () => {
    // 200 modules + one loose top-level entry ⇒ 201 ⇒ the last one is dropped
    const mods = Array.from({ length: 200 }, (_, i) => `<item identifier="m${i}"><title>M${i}</title></item>`).join('');
    const res = '<resource identifier="r" type="webcontent" href="p.html"><file href="p.html"/></resource>';
    const loose = '<item identifier="l" identifierref="r"><title>Lös</title></item>';
    const p = await parse(pkgOf(mods + loose, res, { 'p.html': '<p>x</p>' }));
    expect(p.doc.modules).toHaveLength(200);
    expect(codes(p)).toContain('limits');
    // 501 loose lessons ⇒ truncated to 500
    const many = Array.from({ length: 501 }, (_, i) => `<item identifier="l${i}" identifierref="r"><title>L${i}</title></item>`).join('');
    const q = await parse(pkgOf(many, res, { 'p.html': '<p>x</p>' }));
    expect(q.doc.modules[0].lessons).toHaveLength(500);
    expect(codes(q)).toContain('limits');
  });

  it('prototype keys as href cause no crash', async () => {
    const items = ['constructor', 'toString', '__proto__', 'valueOf'].map((n, i) => `<item identifier="i${i}" identifierref="r${i}"><title>${n}</title></item>`).join('');
    const res = ['constructor', 'toString', '__proto__', 'valueOf']
      .map((n, i) => `<resource identifier="r${i}" type="webcontent" href="${n}"><file href="${n}"/></resource>`).join('');
    const p = await parse(pkgOf(`<item identifier="s"><title>S</title>${items}</item>`, res));
    expect(allLessons(p)).toEqual([]);
  });

  it('asset text without a file in the package is reported as missing', async () => {
    const res = '<resource identifier="r" type="webcontent" href="p.html"><file href="p.html"/></resource>';
    const items = '<item identifier="s"><title>S</title><item identifier="l" identifierref="r"><title>L</title></item></item>';
    const p = await parse(pkgOf(items, res, { 'p.html': '<p>asset:assets/x.png</p>' }));
    expect(p.missingAssets).toEqual(['asset:assets/x.png']);
  });

  it('images go through the same conversion/metadata stripping as .kurs.zip', async () => {
    const res = '<resource identifier="r" type="webcontent" href="p.html"><file href="p.html"/><file href="a.avif"/></resource>';
    const items = '<item identifier="s"><title>S</title><item identifier="l" identifierref="r"><title>L</title></item></item>';
    const pkg = pkgOf(items, res, { 'p.html': '<p><img src="a.avif" alt="x"></p>' });
    const avif = new Uint8Array([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
    const files = { ...unzipSync(pkg), 'a.avif': avif };
    const z = zipSync(files);
    // The browser cannot decode the format ⇒ the image is omitted with a warning instead of stopping the import.
    const unsupported = vi.fn(async () => { throw new ImageMetadataError('unsupported'); });
    const p = await parseCartridgeBytes(z, 'x.imscc', unsupported);
    expect(unsupported).toHaveBeenCalledTimes(1);
    expect(p.unsupportedAssets).toHaveLength(1);
    expect(p.unsupportedAssets[0]).toMatch(/^asset:.*\.avif$/);
    expect(p.convertedAssets).toEqual({});
    // Broken image ⇒ the import is stopped with bad_image.
    const broken = async () => { throw new ImageMetadataError('invalid'); };
    await expect(parseCartridgeBytes(z, 'x.imscc', broken)).rejects.toMatchObject({ code: 'bad_image' });
  });
});

describe('language in CC packages', () => {
  const noLang = () => zipOf({
    'imsmanifest.xml': manifest({
      lang: null,
      org: '<item identifier="a1" identifierref="p1"><title>Sida</title></item>',
      resources: '<resource identifier="p1" type="webcontent" href="p.html"><file href="p.html"/></resource>',
    }),
    'p.html': '<html><body><p>Hej</p></body></html>',
  });

  it('falls back to English when the package has no language', async () => {
    const p = await parse(noLang());
    expect(p.doc.language).toBe('en');
    expect(defaultImportLanguage(p, ['sv', 'en'])).toBe('en');
  });

  it('uses the package\'s language as the default and the chosen language is written into the course', async () => {
    const sv = await parse(zipOf({
      'imsmanifest.xml': manifest({
        lang: 'sv-SE',
        org: '<item identifier="a1" identifierref="p1"><title>Sida</title></item>',
        resources: '<resource identifier="p1" type="webcontent" href="p.html"><file href="p.html"/></resource>',
      }),
      'p.html': '<html><body><p>Hej</p></body></html>',
    }));
    expect(defaultImportLanguage(sv, ['sv', 'en'])).toBe('sv');
    const picked = withCourseLanguage(await parse(noLang()), 'sv');
    expect(picked.doc.language).toBe('sv');
    expect(COURSE_SCHEMAS[1].safeParse(picked.doc).success).toBe(true);
  });
});
