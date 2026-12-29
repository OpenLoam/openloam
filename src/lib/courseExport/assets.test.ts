import { describe, expect, it } from 'vitest';
import { ASSET_REF_REGEX, collectAssetRefs, collectMediaUrls, isSafeZipPath, mapDocRefs, mediaRegex } from './assets';
import type { CourseDoc } from './schema';
import { COURSE_SCHEMAS } from './schema';

const PREFIX = 'https://x.supabase.co/storage/v1/object/public/media/';

const doc = (): CourseDoc =>
  COURSE_SCHEMAS[1].parse({
    title: 'T', slug: 't',
    coverImage: `${PREFIX}omslag.jpg`,
    modules: [{
      title: 'M',
      lessons: [{
        title: 'L', slug: 'l', type: 'text',
        html: `<p><img src="${PREFIX}a.png"><a href='${PREFIX}b.pdf'>b</a><img src="https://annan.se/c.png"></p>`,
        attachments: [
          { name: 'B.pdf', file: `${PREFIX}attachments/1-B.pdf`, mime: 'application/pdf', size: 1 },
          { name: 'Extern', file: 'https://annan.se/e.pdf' },
        ],
      }],
    }],
  });

describe('isSafeZipPath', () => {
  it.each([
    ['manifest.json', true],
    ['course.json', true],
    ['assets/' + 'a'.repeat(64) + '.png', true],
    ['../course.json', false],
    ['assets/../x.png', false],
    ['/etc/passwd', false],
    ['assets\\x.png', false],
    ['assets/x.svg', false],
    ['assets/x.html', false],
    ['assets/x.js', false],
    ['assets/.hidden.png', false],
    ['other.json', false],
    ['assets/sub/x.png', false],
  ])('%s → %s', (p, ok) => expect(isSafeZipPath(p)).toBe(ok));
});

describe('media references', () => {
  it('collects only media URLs from its own bucket', () => {
    expect(collectMediaUrls(doc(), PREFIX).sort()).toEqual(
      [`${PREFIX}omslag.jpg`, `${PREFIX}a.png`, `${PREFIX}b.pdf`, `${PREFIX}attachments/1-B.pdf`].sort(),
    );
  });

  it('rewrites to asset: and back, external URLs are not touched', () => {
    const d = doc();
    const ids = new Map<string, number>();
    const out = mapDocRefs(d, (u) => `asset:assets/${ids.set(u, ids.get(u) ?? ids.size).get(u)}.png`, mediaRegex(PREFIX));
    expect(out.coverImage).toMatch(/^asset:assets\//);
    expect(out.modules[0].lessons[0].html).toContain('https://annan.se/c.png');
    expect(out.modules[0].lessons[0].html).not.toContain(PREFIX);
    expect(out.modules[0].lessons[0].attachments[1].file).toBe('https://annan.se/e.pdf');
    expect(collectAssetRefs(out).length).toBe(4);
    expect(collectMediaUrls(out, PREFIX)).toEqual([]);
  });

  it('reference that cannot be resolved: cover is nulled, attachment and html reference are removed', () => {
    const ids = new Map<string, number>();
    const exported = mapDocRefs(doc(), (u) => `asset:assets/${ids.set(u, ids.get(u) ?? ids.size).get(u)}.png`, mediaRegex(PREFIX));
    const imported = mapDocRefs(exported, () => null, ASSET_REF_REGEX);
    expect(imported.coverImage).toBeNull();
    expect(imported.modules[0].lessons[0].attachments.map((a) => a.name)).toEqual(['Extern']);
    expect(imported.modules[0].lessons[0].html).not.toContain('asset:');
  });
});
