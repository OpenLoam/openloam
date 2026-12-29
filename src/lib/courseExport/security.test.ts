import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co');

import { isMediaUrl } from './exporter';
import { rowsToExport, toSlug } from './mapping';
import { cleanLessonHtml } from './sanitize';
import { COURSE_SCHEMAS } from './schema';
import { ZipError, unpackZip } from './zip';
import type { CourseRow, LessonRow, ModuleRow } from './rows';

const enc = (html: string) => btoa(encodeURIComponent(html));
const dec = (b64: string) => decodeURIComponent(atob(b64));

describe('cleanLessonHtml (raw-html-block)', () => {
  it('HTML hidden in data-html is also sanitized, and the block remains', () => {
    const evil = `<div data-type="raw-html" data-html="${enc('<p>ok</p><img src=x onerror=alert(1)><script>alert(2)</script>')}"><p>ok</p></div>`;
    const out = cleanLessonHtml(evil)!;
    const attr = /data-html="([^"]+)"/.exec(out)![1];
    const inner = dec(attr);
    expect(inner).toContain('<p>ok</p>');
    expect(inner).not.toMatch(/onerror|<script/i);
    expect(out).toContain('data-type="raw-html"');
  });

  it('data-html on other elements and broken encoding are removed', () => {
    expect(cleanLessonHtml(`<div data-html="${enc('<img src=x onerror=alert(1)>')}">x</div>`)).not.toContain('data-html');
    expect(cleanLessonHtml(`<div data-type="raw-html" data-html="%%%ogiltigt">x</div>`)).not.toContain('data-html');
  });

  it('ordinary HTML is sanitized as before', () => {
    expect(cleanLessonHtml('<p onclick="x()">hej<script>1</script></p>')).toBe('<p>hej</p>');
  });
});

describe('unpackZip', () => {
  // Changes the "uncompressed size" in the central directory for the first entry.
  const patchOriginalSize = (zip: Uint8Array, size: number) => {
    const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    for (let i = zip.length - 22; i >= 0; i--) {
      if (v.getUint32(i, true) === 0x02014b50) {
        v.setUint32(i + 24, size, true);
        return zip;
      }
    }
    throw new Error('ingen central directory');
  };

  it('rejects a stored entry whose header lies about originalSize', () => {
    const zip = zipSync({ 'course.json': [strToU8('{"a":1}'), { level: 0 }] });
    patchOriginalSize(zip, 0);
    expect(() => unpackZip(zip)).toThrowError(ZipError);
  });

  it('skips macOS junk', () => {
    const ok = zipSync({ 'manifest.json': strToU8('{}'), '__MACOSX/._manifest.json': strToU8('x'), '.DS_Store': strToU8('x') });
    expect(Object.keys(unpackZip(ok))).toEqual(['manifest.json']);
  });
});

describe('schema hardening', () => {
  const base = (over: Record<string, unknown>) => ({ title: 'T', slug: 't', modules: [], ...over });
  const parse = (d: unknown) => COURSE_SCHEMAS[1].safeParse(d).success;

  it('rejects invalid currency, slug, language and drip date', () => {
    expect(parse(base({ pricing: { currency: '1$a' } }))).toBe(false);
    expect(parse(base({ slug: 'har mellanslag/och?fraga' }))).toBe(false);
    expect(parse(base({ language: 'sv; drop' }))).toBe(false);
    expect(parse(base({ modules: [{ title: 'M', drip: { from: 'inte-ett-datum' }, lessons: [] }] }))).toBe(false);
    expect(parse(base({ pricing: { currency: 'EUR' }, slug: 'hallbar-vardag' }))).toBe(true);
  });

  it('rejects a quiz question where correctIndex points outside options', () => {
    const q = (correctIndex: number) =>
      base({ modules: [{ title: 'M', lessons: [{ title: 'Q', slug: 'q', type: 'quiz', quiz: { questions: [{ question: '?', options: ['a', 'b'], correctIndex }] } }] }] });
    expect(parse(q(1))).toBe(true);
    expect(parse(q(2))).toBe(false);
  });
});

describe('export', () => {
  const course = {
    id: 'c', title: 'T', slug: 'Åre Kurs!', description: null, cover_image_url: null, is_free: true, price_cents: 0,
    currency: 'SEK', is_published: false, created_at: '', updated_at: '', language: 'sv',
    trailer_url: '<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>', course_goal_enabled: false,
    coaching_price_cents: 0, coaching_cal_url: '', discord_category_id: null, discord_structure_created_at: null,
  } as CourseRow;
  const mod = {
    id: 'm', course_id: 'c', title: 'M', position: 0, created_at: '', available_after_days: null, available_from: null,
    send_reminder_email: false, goals_enabled: false, discord_forum_channel_id: null, discord_role_id: null, discord_role_name: null,
  } as ModuleRow;
  const lesson = {
    id: 'l', module_id: 'm', title: 'V', content_html: null,
    video_url: '<iframe src="https://iframe.mediadelivery.net/embed/1/2" allowfullscreen></iframe>', position: 0,
    is_free_preview: false, created_at: '', content: null, content_type: 'video', slug: 'Lektion_1',
    coaching_booking_url: null, webinar_starts_at: null, webinar_live_url: null, webinar_recorded_url: null,
    reflection_enabled: false, reflection_question: null, attachments: null, discord_thread_id: null, discord_thread_enabled: false,
  } as LessonRow;

  it('iframe code in a video field is exported as a URL and slugs are normalized, so the import passes the schema', () => {
    const doc = rowsToExport(course, [mod], [lesson]);
    expect(doc.modules[0].lessons[0].videoUrl).toBe('https://iframe.mediadelivery.net/embed/1/2');
    expect(doc.trailerUrl).toMatch(/^https:\/\//);
    expect(doc.slug).toBe('are-kurs');
    expect(doc.modules[0].lessons[0].slug).toBe('lektion-1');
    expect(COURSE_SCHEMAS[1].safeParse(JSON.parse(JSON.stringify(doc))).success).toBe(true);
  });

  it('toSlug always gives something valid', () => {
    expect(toSlug('!!!')).toBe('kurs');
  });

  it('fetches only the public objects of the media bucket', () => {
    const p = 'https://x.supabase.co/storage/v1/object/public/media/';
    expect(isMediaUrl(`${p}a.png`)).toBe(true);
    expect(isMediaUrl('https://x.supabase.co/rest/v1/profiles')).toBe(false);
    expect(isMediaUrl('https://evil.example/storage/v1/object/public/media/a.png')).toBe(false);
    expect(isMediaUrl(`${p}..%2f..%2fother/a.png`)).toBe(false);
    expect(isMediaUrl(`${p}../other-bucket/a.png`)).toBe(false);
  });
});
