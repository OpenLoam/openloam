import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { data: unknown; error: { code: string; message: string } | null };
const db = vi.hoisted(() => ({ results: {} as Record<string, Result> }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const b: Record<string, unknown> = { then: (ok: (v: unknown) => void) => Promise.resolve(db.results[table]).then(ok) };
      for (const m of ['select', 'order', 'range', 'eq', 'maybeSingle']) b[m] = () => b;
      return b;
    },
  },
}));

import { exportBlogWxr } from './exporter';
import { parseWxrFile } from './wxrImport';

const post = (id: string, over = {}) => ({ id, title: id, slug: id, body: '<p>x</p>', is_published: true, lang: 'sv', show_comment_archive: true, blog_post_tags: [], ...over });
const comment = (id: string, post_id: string) => ({ id, post_id, parent_id: null, posted_at: null, body: `text ${id}`, role: 'reader' });
const run = async () => {
  const { blob } = await exportBlogWxr({ siteTitle: 'B', siteUrl: 'https://example.se', authorName: 'A', readerName: 'R', language: 'sv' });
  return (await parseWxrFile(blob)).posts.map((p) => [p.slug, p.comments.length, p.hideComments]);
};

beforeEach(() => {
  db.results = {
    blog_posts: { data: [post('a'), post('b', { show_comment_archive: false }), post('c')], error: null },
    blog_comment_archive: { data: [comment('1', 'a'), comment('2', 'b')], error: null },
    admin_settings: { data: null, error: null },
  };
});

describe('exportBlogWxr ⇒ import: switched-off comment archives', () => {
  it('only the post that is off is hidden when the site switch is on', async () => {
    expect(await run()).toEqual([['a', 1, false], ['b', 1, true], ['c', 0, false]]);
  });

  it('every post with comments is hidden when the site switch is off', async () => {
    db.results.admin_settings.data = { value: '{"v":1,"enabled":false}' };
    expect(await run()).toEqual([['a', 1, true], ['b', 1, true], ['c', 0, false]]);
  });

  it('fails when the site switch cannot be read, instead of exporting as visible', async () => {
    db.results.admin_settings.error = { code: '500', message: 'boom' };
    await expect(run()).rejects.toMatchObject({ message: 'boom' });
  });

  it('works before the migration has been run', async () => {
    db.results.blog_comment_archive = { data: null, error: { code: 'PGRST205', message: '' } };
    expect(await run()).toEqual([['a', 0, false], ['b', 0, false], ['c', 0, false]]);
  });
});
