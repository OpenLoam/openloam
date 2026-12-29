import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { COURSE_SCHEMAS, type CourseDoc } from '../schema';
import { buildCartridge, packCartridge } from './build';
import { addLinksAfterIframes, watchUrlForEmbed } from './embedLinks';
import { assignFileNames, safeBaseName } from './filenames';
import { CC_PROFILES } from './constants';

const CC_NS = CC_PROFILES['1.1'].ns;
const CC_RESOURCE_TYPE = CC_PROFILES['1.1'].resourceType;
import { escapeXml, safeHttpUrl } from './xml';

const SHA = 'a'.repeat(64);
const PNG = `assets/${SHA}.png`;
const PDF = `assets/${'b'.repeat(64)}.pdf`;

const doc = (over: Partial<CourseDoc> = {}): CourseDoc =>
  COURSE_SCHEMAS[1].parse({
    title: 'Kurs <b>1</b> & "co"',
    slug: 'kurs',
    language: 'sv',
    description: 'Beskrivning\n\nandra stycket <script>x</script>',
    coverImage: `asset:${PNG}`,
    trailerUrl: 'https://youtu.be/abc',
    pricing: { isFree: false, priceCents: 12900, currency: 'SEK' },
    modules: [
      {
        title: 'Modul <img src=x onerror=alert(1)>',
        drip: { afterDays: 7 },
        lessons: [
          {
            title: 'Text "ett"', slug: 'ett', type: 'text',
            html: `<p>Hej <img src="asset:${PNG}"><a href="asset:${PDF}">pdf</a></p><script>alert(1)</script><img src=x onerror=alert(2)>`,
            reflection: { enabled: true, question: 'Vad tar du med dig <i>?' },
            attachments: [
              { name: 'Bilaga & co', file: `asset:${PDF}` },
              { name: 'Extern', file: 'https://example.com/a.pdf' },
              { name: 'Ond', file: 'https://example.com/a' },
            ],
            isFreePreview: true,
          },
          { title: 'Video', slug: 'video', type: 'video', videoUrl: 'https://vimeo.com/1' },
          { title: 'Video med text', slug: 'video2', type: 'video', videoUrl: 'https://vimeo.com/2', html: '<p>Se</p>' },
          {
            title: 'Quiz', slug: 'quiz', type: 'quiz',
            quiz: { questions: [{ question: 'Fråga <1>?', options: ['A & B', 'C'], correctIndex: 1, explanation: 'För att "C"' }] },
          },
          { title: 'Tomt quiz', slug: 'tq', type: 'quiz' },
          { title: 'Coaching', slug: 'co', type: 'coaching', coachingBookingUrl: 'https://cal.com/x' },
          { title: 'Webb', slug: 'web', type: 'webinar', webinar: { recordedUrl: 'https://vimeo.com/3' }, discordThread: true },
          { title: 'Konstig', slug: 'k', type: 'h5p' },
        ],
      },
      { title: 'Tom modul', lessons: [] },
    ],
    ...over,
  });

const assets = () => ({ [PNG]: new Uint8Array([1, 2, 3]), [PDF]: new Uint8Array([4, 5]) });
const NAMES = { [PNG]: 'Omslag.png' };

const parseXml = (s: string) => {
  const d = new DOMParser().parseFromString(s, 'application/xml');
  expect(d.getElementsByTagName('parsererror').length).toBe(0);
  return d;
};

it('images in the package never get the loading attribute of the display', () => {
  const img = (n: number) => `<img src="https://x.se/${n}.png" alt="" style="width:100%">`;
  const { text } = buildCartridge({
    doc: doc({ modules: COURSE_SCHEMAS[1].parse({
      title: 'K', slug: 'k', language: 'sv', pricing: { isFree: true, priceCents: 0, currency: 'SEK' },
      modules: [{ title: 'M', lessons: [{ title: 'L', slug: 'l', type: 'text', html: img(1) + img(2) }] }],
    }).modules }),
    assets: assets(),
  });
  const all = Object.values(text).join('');
  expect(all).toContain('https://x.se/2.png');
  expect(all).not.toContain('loading=');
});

describe('buildCartridge: manifest', () => {
  const pkg = buildCartridge({ doc: doc(), assets: assets(), names: NAMES, keptAsLinks: ['https://x.supabase.co/storage/v1/object/public/media/<evil>.png'] });
  const m = parseXml(pkg.text['imsmanifest.xml']);

  it('is well-formed XML in the CC 1.1 namespace (default) with the right schema', () => {
    expect(m.documentElement.localName).toBe('manifest');
    expect(m.documentElement.namespaceURI).toBe(CC_NS.manifest);
    expect(m.getElementsByTagName('schema')[0].textContent).toBe('IMS Common Cartridge');
    expect(m.getElementsByTagName('schemaversion')[0].textContent).toBe('1.1.0');
  });

  it('has organizations corresponding to modules and lessons', () => {
    const root = m.getElementsByTagName('organization')[0].children[0];
    const top = [...root.children].filter((c) => c.localName === 'item');
    // One course + two modules
    expect(top).toHaveLength(3);
    const modul = top[1];
    expect(modul.querySelector('title')?.textContent).toBe('Modul <img src=x onerror=alert(1)>');
    expect([...modul.children].filter((c) => c.localName === 'item')).toHaveLength(8);
    expect(top[2].getAttribute('identifierref')).toBeNull();
  });

  it('has a resource with a file in the package for every reference, and unique ids', () => {
    const all = new Set([...Object.keys(pkg.text), ...Object.keys(pkg.binary)]);
    const ids = new Set<string>();
    for (const r of [...m.getElementsByTagName('resource')]) {
      const id = r.getAttribute('identifier')!;
      expect(ids.has(id)).toBe(false);
      ids.add(id);
      const files = [...r.getElementsByTagName('file')];
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) expect(all.has(f.getAttribute('href')!)).toBe(true);
      const href = r.getAttribute('href');
      if (href) expect(all.has(href)).toBe(true);
    }
    for (const el of [...m.querySelectorAll('item[identifierref], dependency')]) {
      expect(ids.has(el.getAttribute('identifierref')!)).toBe(true);
    }
  });

  it('uses the right resource types', () => {
    const types = new Set([...m.getElementsByTagName('resource')].map((r) => r.getAttribute('type')));
    expect(types).toEqual(new Set([CC_RESOURCE_TYPE.webContent, CC_RESOURCE_TYPE.webLink, CC_RESOURCE_TYPE.assessment]));
  });

  it('a pure video lesson becomes a web link, with escaped title and url', () => {
    const link = Object.entries(pkg.text).find(([k]) => k.startsWith('links/'))![1];
    const d = parseXml(link);
    expect(d.documentElement.namespaceURI).toBe(CC_NS.webLink);
    expect(d.getElementsByTagName('url')[0].getAttribute('href')).toBe('https://vimeo.com/1');
  });

  it('escapes malicious titles so that no element sneaks in', () => {
    expect(m.getElementsByTagName('img')).toHaveLength(0);
    expect(m.getElementsByTagName('lomimscc:string')[0]?.textContent ?? m.getElementsByTagNameNS(CC_NS.lom, 'string')[0].textContent).toBe('Kurs <b>1</b> & "co"');
  });
});

describe('buildCartridge: pages', () => {
  const pkg = buildCartridge({ doc: doc(), assets: assets(), names: NAMES });
  const pages = Object.entries(pkg.text).filter(([k]) => k.startsWith('web_resources/pages/'));
  const lesson = pages.map(([, v]) => v).find((v) => v.includes('Hej'))!;

  it('sanitizes lesson HTML (scripts and event attributes removed)', () => {
    expect(lesson).not.toMatch(/<script|onerror/i);
    for (const [, html] of pages) expect(html).not.toMatch(/<script|onerror/i);
  });

  it('rewrites media references to relative paths that exist in the package', () => {
    expect(lesson).toContain('src="../assets/omslag.png"');
    expect(lesson).not.toContain('asset:');
    expect(pkg.binary['web_resources/assets/omslag.png']).toBeDefined();
  });

  it('includes reflection question, attachments (only http(s)) and escapes them', () => {
    expect(lesson).toContain('Vad tar du med dig &lt;i&gt;?');
    expect(lesson).toContain('Bilaga &amp; co');
    expect(lesson).toContain('https://example.com/a.pdf');
  });

  it('escapes the title in the header', () => {
    expect(lesson).toContain('<h1>Text &quot;ett&quot;</h1>');
  });

  it('the overview escapes the description', () => {
    const overview = pages.map(([, v]) => v).find((v) => v.includes('andra stycket'))!;
    expect(overview).not.toContain('<script');
    expect(overview).toContain('&lt;script&gt;');
  });

  it('does not write javascript: links as href', () => {
    const base = doc();
    const bad = {
      ...base,
      trailerUrl: null,
      modules: [{ ...base.modules[0], lessons: [{ ...base.modules[0].lessons[5], coachingBookingUrl: 'javascript:alert(1)' }] }],
    } as CourseDoc;
    const p = buildCartridge({ doc: bad, assets: {} });
    expect(Object.values(p.text).join('\n')).not.toContain('javascript:');
  });
});

describe('buildCartridge: quiz (QTI)', () => {
  const pkg = buildCartridge({ doc: doc(), assets: {} });
  const qti = pkg.text[Object.keys(pkg.text).find((k) => k.startsWith('quizzes/'))!];
  const d = parseXml(qti);

  it('is QTI 1.2 with the right answer and escaped text', () => {
    expect(d.documentElement.namespaceURI).toBe(CC_NS.qti);
    expect(qti).toContain('<fieldentry>cc.exam.v0p1</fieldentry>');
    expect(qti).toContain('<fieldlabel>cc_maxattempts</fieldlabel>');
    expect(qti).toContain('<fieldentry>cc.multiple_choice.v0p1</fieldentry>');
    expect(d.querySelector('item > itemmetadata')).not.toBeNull();
    expect(qti).toContain('Fråga &lt;1&gt;?');
    expect(qti).toContain('A &amp; B');
    const varequal = d.getElementsByTagName('varequal')[0].textContent;
    const labels = [...d.getElementsByTagName('response_label')].map((l) => l.getAttribute('ident'));
    expect(varequal).toBe(labels[1]);
  });

  it('quiz without questions becomes a page with a notice, not an empty assessment', () => {
    const only = Object.values(pkg.text).filter((v) => v.includes('<assessment'));
    expect(only).toHaveLength(1);
    expect(Object.values(pkg.text).some((v) => v.includes('Quizet saknar frågor'))).toBe(true);
  });
});

describe('quiz lesson with material', () => {
  const base = doc();
  const quizLesson = {
    ...base.modules[0].lessons[3],
    html: '<p>Läs först</p>',
    videoUrl: 'https://vimeo.com/9',
    reflection: { enabled: true, question: 'Reflektera' },
    attachments: [{ name: 'Underlag', file: `asset:${PDF}`, mime: '', size: 0 }],
  };
  const pkg = buildCartridge({ doc: { ...base, modules: [{ ...base.modules[0], lessons: [quizLesson] }] } as CourseDoc, assets: assets(), names: NAMES });
  const m = parseXml(pkg.text['imsmanifest.xml']);

  it('gets a material page next to the quiz with attachments and reflection', () => {
    const items = [...m.querySelectorAll('item item item')];
    expect(items.map((i) => i.querySelector('title')?.textContent)).toEqual(['Quiz', 'Quiz – material']);
    const page = Object.entries(pkg.text).find(([k, v]) => k.startsWith('web_resources/pages/') && v.includes('Läs först'))![1];
    expect(page).toContain('Reflektera');
    expect(page).toContain('../assets/underlag.pdf');
    expect(page).toContain('https://vimeo.com/9');
    expect(page).not.toContain('Quizet saknar frågor');
    const res = [...m.getElementsByTagName('resource')].find((r) => r.getAttribute('href')?.endsWith('.html') && r.querySelector('dependency'));
    expect(res).toBeTruthy();
  });

  it('a pure quiz gets no material page', () => {
    const only = buildCartridge({ doc: { ...base, modules: [{ ...base.modules[0], lessons: [base.modules[0].lessons[3]] }] } as CourseDoc, assets: {} });
    const mm = parseXml(only.text['imsmanifest.xml']);
    expect([...mm.querySelectorAll('item item item')]).toHaveLength(1);
  });
});

describe('README.html', () => {
  const pkg = buildCartridge({ doc: doc(), assets: assets(), names: NAMES, keptAsLinks: ['https://x.supabase.co/storage/v1/object/public/media/<evil>.png'] });
  const readme = pkg.text['README.html'];

  it('exists, is registered as a resource and describes what has no counterpart', () => {
    expect(pkg.text['imsmanifest.xml']).toContain('href="README.html"');
    for (const w of ['Dripschema', 'Coaching', 'Webbinarier', 'Reflektion', 'Discord', 'Pris']) expect(readme).toContain(w);
  });

  it('mentions course-specific things with escaped titles', () => {
    expect(readme).toContain('Modul &lt;img src=x onerror=alert(1)&gt;');
    expect(readme).toContain('Webb');
    expect(readme).toContain('Konstig');
    expect(readme).toContain('Tomt quiz');
    expect(readme).toContain('129.00 SEK');
    expect(readme).toContain('&lt;evil&gt;');
    expect(readme).not.toContain('<evil>');
    expect(readme).not.toContain('<img src=x');
  });

  it('is written in English for non-Swedish courses', () => {
    const en = buildCartridge({ doc: doc({ language: 'en' }), assets: {} }).text['README.html'];
    expect(en).toContain('Not included');
  });
});

describe('packCartridge', () => {
  it('gives a zip with the manifest and all files', () => {
    const pkg = buildCartridge({ doc: doc(), assets: assets(), names: NAMES });
    const files = unzipSync(packCartridge(pkg));
    expect(Object.keys(files).sort()).toEqual([...Object.keys(pkg.text), ...Object.keys(pkg.binary)].sort());
    expect(strFromU8(files['imsmanifest.xml'])).toContain('<manifest');
    expect([...files['web_resources/assets/omslag.png']]).toEqual([1, 2, 3]);
  });
});

describe('xml helpers', () => {
  it('escapes and removes invalid characters', () => {
    expect(escapeXml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    expect(escapeXml('a\u0000b\u0008c\uD800d')).toBe('abcd');
    expect(escapeXml(null)).toBe('');
  });
  it('lets only http(s) through', () => {
    expect(safeHttpUrl('https://a.se/x')).toBe('https://a.se/x');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
    expect(safeHttpUrl('inte en url')).toBeNull();
  });
});

describe('file names in the package', () => {
  const HASH = (c: string) => `assets/${c.repeat(64)}`;

  it('cleans names to safe characters and keeps the allowed extension', () => {
    expect(safeBaseName('Kursplan Åäö 2026.PDF', 'pdf', 'fil')).toBe('kursplan-aao-2026');
    expect(safeBaseName('../x.pdf', 'pdf', 'fil')).toBe('x');
    expect(safeBaseName('<script>.pdf', 'pdf', 'fil')).toBe('script');
    expect(safeBaseName('a/b\\c.pdf', 'pdf', 'fil')).toBe('c');
    expect(safeBaseName('....pdf', 'pdf', 'fil')).toBe('fil');
    expect(safeBaseName('x'.repeat(500), 'pdf', 'fil').length).toBeLessThanOrEqual(60);
  });

  it('gives serial numbers on collisions and the same name to the same file', () => {
    const m = assignFileNames(
      [[`${HASH('a')}.pdf`, 'Kursplan.pdf'], [`${HASH('b')}.pdf`, 'kursplan.pdf'], [`${HASH('a')}.pdf`, 'annat.pdf'], [`${HASH('c')}.png`, 'kursplan']],
      'fil',
    );
    expect(m.get(`${HASH('a')}.pdf`)).toBe('kursplan.pdf');
    expect(m.get(`${HASH('b')}.pdf`)).toBe('kursplan-2.pdf');
    expect(m.get(`${HASH('c')}.png`)).toBe('kursplan.png');
  });

  it('malicious names become safe files in the package and the manifest points to them', () => {
    const evil = [`${HASH('d')}.pdf`, `${HASH('e')}.pdf`, `${HASH('f')}.pdf`];
    const d = doc({
      modules: [{
        title: 'M', lessons: [{
          title: 'L', slug: 'l', type: 'text',
          attachments: [
            { name: '../x.pdf', file: `asset:${evil[0]}` },
            { name: '<script>.pdf', file: `asset:${evil[1]}` },
            { name: `${'lång'.repeat(60)}.pdf`, file: `asset:${evil[2]}` },
          ],
        }],
      }],
    } as Partial<CourseDoc>);
    const pkg = buildCartridge({ doc: d, assets: Object.fromEntries(evil.map((e) => [e, new Uint8Array([1])])) });
    const paths = Object.keys(pkg.binary);
    expect(paths).toHaveLength(3);
    for (const p of paths) {
      expect(p).toMatch(/^web_resources\/assets\/[a-z0-9_-]{1,60}\.pdf$/);
    }
    const m = parseXml(pkg.text['imsmanifest.xml']);
    const hrefs = [...m.getElementsByTagName('file')].map((f) => f.getAttribute('href')!);
    for (const p of paths) expect(hrefs).toContain(p);
  });

  it('the same file in several places is packed once', () => {
    const d = doc();
    const pkg = buildCartridge({ doc: d, assets: assets(), names: NAMES });
    expect(Object.keys(pkg.binary).sort()).toEqual(['web_resources/assets/bilaga-co.pdf', 'web_resources/assets/omslag.png']);
  });

  it('all files in the manifest exist in the zip', () => {
    const pkg = buildCartridge({ doc: doc(), assets: assets(), names: NAMES });
    const files = unzipSync(packCartridge(pkg));
    const m = parseXml(pkg.text['imsmanifest.xml']);
    for (const f of [...m.getElementsByTagName('file')]) expect(files[f.getAttribute('href')!]).toBeDefined();
  });
});

describe('iframe is followed by an ordinary link', () => {
  it('derives the watch page for YouTube, Vimeo and Bunny', () => {
    expect(watchUrlForEmbed('https://www.youtube.com/embed/abcdefghijk')).toBe('https://www.youtube.com/watch?v=abcdefghijk');
    expect(watchUrlForEmbed('https://player.vimeo.com/video/123')).toBe('https://vimeo.com/123');
    expect(watchUrlForEmbed('https://iframe.mediadelivery.net/embed/12/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa?autoplay=false'))
      .toBe('https://iframe.mediadelivery.net/play/12/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    expect(watchUrlForEmbed('javascript:alert(1)')).toBeNull();
  });

  it('puts the link right after each iframe', () => {
    const out = addLinksAfterIframes('<p>a</p><iframe src="https://player.vimeo.com/video/5"></iframe><p>b</p>', { video: 'Se videon', embed: 'Öppna' });
    expect(out).toMatch(/<\/iframe><p><a href="https:\/\/vimeo\.com\/5"[^>]*>Se videon<\/a><\/p><p>b/);
  });

  it('a lesson with an allowed video iframe gets iframe and link in the page', () => {
    const d = doc({
      modules: [{ title: 'M', lessons: [{ title: 'V', slug: 'v', type: 'text', html: '<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>' }] }],
    } as Partial<CourseDoc>);
    const page = Object.entries(buildCartridge({ doc: d, assets: {} }).text).find(([k, v]) => k.includes('pages/') && v.includes('<iframe'))![1];
    expect(page).toContain('<iframe');
    expect(page).toContain('href="https://www.youtube.com/watch?v=abcdefghijk"');
    expect(page).toContain('Se videon');
  });
});

describe('buildCartridge: versioner', () => {
  const build = (version?: '1.1' | '1.3') => buildCartridge({ doc: doc(), assets: assets(), names: NAMES, version });
  const types = (xml: string) => new Set([...parseXml(xml).getElementsByTagName('resource')].map((r) => r.getAttribute('type')));

  it('1.1 is the default and uses exactly the 1.1 namespaces, schema locations and resource types', () => {
    const xml = build().text['imsmanifest.xml'];
    expect(xml).toBe(build('1.1').text['imsmanifest.xml']);
    const m = parseXml(xml);
    expect(m.documentElement.namespaceURI).toBe('http://www.imsglobal.org/xsd/imsccv1p1/imscp_v1p1');
    expect(m.documentElement.getAttribute('xmlns:lomimscc')).toBe('http://ltsc.ieee.org/xsd/imsccv1p1/LOM/manifest');
    expect(m.getElementsByTagName('schemaversion')[0].textContent).toBe('1.1.0');
    expect(xml).toContain('http://www.imsglobal.org/profile/cc/ccv1p1/ccv1p1_imscp_v1p2_v1p0.xsd');
    expect(xml).toContain('http://www.imsglobal.org/profile/cc/ccv1p1/LOM/ccv1p1_lommanifest_v1p0.xsd');
    expect(xml).not.toMatch(/1p3/);
    expect(types(xml)).toEqual(new Set(['webcontent', 'imswl_xmlv1p1', 'imsqti_xmlv1p2/imscc_xmlv1p1/assessment']));
  });

  it('1.1: web link and QTI have the 1.1 namespace and schema location, the rest is unchanged QTI 1.2', () => {
    const pkg = build('1.1');
    const link = Object.entries(pkg.text).find(([k]) => k.startsWith('links/'))![1];
    expect(parseXml(link).documentElement.namespaceURI).toBe('http://www.imsglobal.org/xsd/imsccv1p1/imswl_v1p1');
    expect(link).toContain('ccv1p1_imswl_v1p1.xsd');
    const quiz = Object.entries(pkg.text).find(([k]) => k.startsWith('quizzes/'))![1];
    expect(parseXml(quiz).documentElement.namespaceURI).toBe('http://www.imsglobal.org/xsd/ims_qtiasiv1p2');
    expect(quiz).toContain('ccv1p1_qtiasiv1p2p1_v1p0.xsd');
    expect(quiz).not.toMatch(/1p3/);
  });

  it('1.3 keeps its namespaces and resource types', () => {
    const xml = build('1.3').text['imsmanifest.xml'];
    const m = parseXml(xml);
    expect(m.documentElement.namespaceURI).toBe('http://www.imsglobal.org/xsd/imsccv1p3/imscp_v1p1');
    expect(m.getElementsByTagName('schemaversion')[0].textContent).toBe('1.3.0');
    expect(types(xml)).toEqual(new Set(['webcontent', 'imswl_xmlv1p3', 'imsqti_xmlv1p2/imscc_xmlv1p3/assessment']));
    expect(xml).not.toMatch(/1p1\/LOM|imsccv1p1|ccv1p1/);
  });

  it('the versions give the same files and structure, only a different version in README.html', () => {
    const a = build('1.1');
    const b = build('1.3');
    expect(Object.keys(a.text).sort()).toEqual(Object.keys(b.text).sort());
    expect(Object.keys(a.binary).sort()).toEqual(Object.keys(b.binary).sort());
    expect(a.text['README.html']).toContain('Common Cartridge 1.1');
    expect(a.text['README.html']).toContain('Moodle');
    expect(b.text['README.html']).toContain('Common Cartridge 1.3');
    expect(b.text['README.html']).not.toContain('Moodle kan inte');
  });
});
