import { describe, expect, it, vi } from 'vitest';
import { COURSE_SCHEMAS } from './schema';
import { isMediaUrl, mediaPrefix, prepareExportFromDoc } from './exporter';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

describe('prepareExportFromDoc: only objects in the media bucket are fetched', () => {
  it('fetches media URLs but never external ones, and packs only the fetched ones', async () => {
    const mediaUrl = `${mediaPrefix()}kurs/a.png`;
    const external = 'https://evil.example.com/b.png';
    const traversal = `${mediaPrefix()}../x.png`;
    const doc = COURSE_SCHEMAS[1].parse({
      title: 'T', slug: 't',
      modules: [{ title: 'M', lessons: [{
        title: 'L', slug: 'l', type: 'text',
        html: `<img src="${mediaUrl}"><img src="${external}">`,
        attachments: [{ name: 'X', file: external }],
      }] }],
    });
    const fetchFn = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))) as unknown as typeof fetch;
    const res = await prepareExportFromDoc(doc, undefined, fetchFn);
    const called = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(called).toEqual([mediaUrl]);
    expect(Object.keys(res.assets)).toHaveLength(1);
    expect(res.doc.modules[0].lessons[0].html).toContain('asset:assets/');
    expect(res.doc.modules[0].lessons[0].html).toContain(external);
    expect(isMediaUrl(external)).toBe(false);
    expect(isMediaUrl(traversal)).toBe(false);
  });

  it('leaves the link when the fetch fails', async () => {
    const mediaUrl = `${mediaPrefix()}a.png`;
    const doc = COURSE_SCHEMAS[1].parse({
      title: 'T', slug: 't', coverImage: mediaUrl, modules: [],
    });
    const fetchFn = (async () => new Response('nej', { status: 404 })) as unknown as typeof fetch;
    const res = await prepareExportFromDoc(doc, undefined, fetchFn);
    expect(res.keptAsLinks).toEqual([mediaUrl]);
    expect(res.doc.coverImage).toBe(mediaUrl);
  });
});
