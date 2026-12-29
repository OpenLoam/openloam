import { beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';

/** Minimal in-memory Supabase mock: tables, storage and auth. */
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  uploads: [] as string[],
  removedFiles: [] as string[],
  failInsertOn: null as string | null,
  /** Simulates a database before migration 20261211120000. */
  noImportColumns: false,
  noRedirectsTable: false,
  /** Before migration 20261225180000. */
  noTagLanguage: false,
  noCommentTable: false,
  failCommentInsert: false,
  nextId: 1,
}));

vi.mock('@/integrations/supabase/client', () => {
  function builder(table: string) {
    let op: 'select' | 'insert' | 'delete' | 'upsert' = 'select';
    let rows: Record<string, unknown>[] = [];
    let ids: string[] | null = null;
    let columns = '*';
    const run = () => {
      const t = (state.tables[table] ??= []);
      if (table === 'blog_comment_archive' && state.noCommentTable) {
        return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.blog_comment_archive'" } };
      }
      if (op === 'insert') {
        if (state.failInsertOn && rows.some((r) => r.slug === state.failInsertOn)) {
          return { data: null, error: { message: 'boom' } };
        }
        if (state.noTagLanguage && table === 'blog_tags' && rows.some((r) => 'lang' in r)) {
          return { data: null, error: { code: 'PGRST204', message: "Could not find the 'lang' column of 'blog_tags' in the schema cache" } };
        }
        if (state.failCommentInsert && table === 'blog_comment_archive') return { data: null, error: { message: 'boom' } };
        const created = rows.map((r) => ({ id: `id-${state.nextId++}`, ...r }));
        t.push(...created);
        return { data: created, error: null };
      }
      if (op === 'upsert') {
        if (state.noRedirectsTable && table === 'blog_redirects') {
          return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.blog_redirects'" } };
        }
        const fresh = rows.filter((r) => !t.some((x) => x.from_path === r.from_path));
        const created = fresh.map((r) => ({ id: `id-${state.nextId++}`, ...r }));
        t.push(...created);
        return { data: created, error: null };
      }
      if (op === 'delete') {
        state.tables[table] = t.filter((r) => !ids!.includes(r.id as string));
        return { data: null, error: null };
      }
      if (state.noImportColumns && table === 'blog_posts' && columns.includes('import_source_id')) {
        return { data: null, error: { code: '42703', message: 'column blog_posts.import_source_id does not exist' } };
      }
      return { data: t, error: null };
    };
    const b = {
      select: (c?: string) => {
        if (op === 'select' && c) columns = c;
        return b;
      },
      limit: () => b,
      insert: (r: Record<string, unknown> | Record<string, unknown>[]) => {
        op = 'insert';
        rows = Array.isArray(r) ? r : [r];
        return b;
      },
      upsert: (r: Record<string, unknown>[]) => {
        op = 'upsert';
        rows = r;
        return b;
      },
      delete: () => {
        op = 'delete';
        return b;
      },
      in: (_col: string, v: string[]) => {
        ids = v;
        return b;
      },
      single: async () => {
        const res = run();
        return { data: Array.isArray(res.data) ? res.data[0] : res.data, error: res.error };
      },
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => Promise.resolve(run()).then(resolve, reject),
    };
    return b;
  }
  return {
    supabase: {
      from: builder,
      auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } } }) },
      storage: {
        from: () => ({
          upload: async (path: string) => {
            // Like Supabase Storage with `upsert: false`: the same path twice is refused.
            if (state.uploads.includes(path)) return { error: { message: 'The resource already exists' } };
            state.uploads.push(path);
            return { error: null };
          },
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://proj.supabase.co/storage/v1/object/public/media/${path}` } }),
          remove: async (paths: string[]) => {
            state.removedFiles.push(...paths);
            return { error: null };
          },
        }),
      },
    },
  };
});

import { importBlog } from './importer';
import { indexUploadsZip } from './images';
import { parseWxrText } from './wxrImport';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel><title>B</title><wp:wxr_version>1.2</wp:wxr_version>
<item><title>Ett</title><content:encoded><![CDATA[<p>Hej<img src="https://old/wp-content/uploads/2019/05/a-300x200.png"><img src="https://old/b.jpg"></p>]]></content:encoded>
<wp:post_name>ett</wp:post_name><wp:status>publish</wp:status><wp:post_type>post</wp:post_type>
<wp:post_date_gmt>2019-05-01 10:00:00</wp:post_date_gmt>
<category domain="post_tag" nicename="resor"><![CDATA[Resor]]></category>
<category domain="category" nicename="mat"><![CDATA[Mat]]></category></item>
<item><title>Två</title><content:encoded><![CDATA[<p>Hej igen</p>]]></content:encoded>
<wp:post_name>tva</wp:post_name><wp:status>draft</wp:status><wp:post_type>post</wp:post_type></item>
</channel></rss>`;

beforeEach(() => {
  state.tables = {
    blog_posts: [{ id: 'old-1', slug: 'tva', title: 'Något annat' }],
    blog_tags: [{ id: 'tag-mat', slug: 'mat', name: 'Mat', sort_order: 3 }],
    blog_post_tags: [],
    blog_redirects: [{ id: 'r-1', from_path: '/?p=2', to_path: '/egen', post_id: null }],
  };
  state.uploads = [];
  state.removedFiles = [];
  state.failInsertOn = null;
  state.noImportColumns = false;
  state.noRedirectsTable = false;
  state.noTagLanguage = false;
  state.noCommentTable = false;
  state.failCommentInsert = false;
  state.nextId = 1;
});

describe('importBlog', () => {
  it('creates drafts, tags, uploads images from the zip and removes missing ones', async () => {
    const uploads = indexUploadsZip(zipSync({ 'uploads/2019/05/a.png': PNG }));
    const res = await importBlog(parseWxrText(XML), { lang: 'en', keepStatus: false, uploads });

    expect(res.imported).toBe(2);
    expect(res.imagesUploaded).toBe(1);
    expect(res.imagesRemoved).toEqual(['https://old/b.jpg']);

    const posts = state.tables.blog_posts.slice(1);
    expect(posts.map((p) => [p.slug, p.is_published, p.lang, p.author_id])).toEqual([
      ['ett', false, 'en', 'admin-1'],
      ['tva-2', false, 'en', 'admin-1'],
    ]);
    expect(posts[0].published_at).toBe('2019-05-01T10:00:00.000Z');
    expect(posts[0].body).toMatch(/<img src="https:\/\/proj\.supabase\.co\/storage\/v1\/object\/public\/media\/imports\/blog-\d+\/[0-9a-f]{64}\.png">/);
    expect(posts[0].body).not.toContain('old/');

    // Existing tag is reused, new one is created after the highest sort_order.
    expect(state.tables.blog_tags.map((t) => [t.slug, t.sort_order])).toEqual([
      ['mat', 3],
      ['resor', 4],
    ]);
    expect(state.tables.blog_post_tags).toHaveLength(2);
  });

  it('new tags get the language of the import, existing ones are left alone', async () => {
    await importBlog(parseWxrText(XML), { lang: 'en', keepStatus: false });
    expect(state.tables.blog_tags.map((t) => [t.slug, t.lang])).toEqual([['mat', undefined], ['resor', 'en']]);
  });

  it('names reused tags of another language, and leaves them alone', async () => {
    state.tables.blog_tags[0].lang = 'sv';
    const res = await importBlog(parseWxrText(XML), { lang: 'en', keepStatus: false });
    expect(res.tagsInOtherLanguage).toEqual(['Mat']);
    expect(state.tables.blog_tags[0].lang).toBe('sv');
  });

  it('no warning when the reused tag has the language of the import or all', async () => {
    state.tables.blog_tags[0].lang = 'en';
    expect((await importBlog(parseWxrText(XML), { lang: 'en', keepStatus: false })).tagsInOtherLanguage).toEqual([]);
  });

  it('a renamed tag is recognised by its name', async () => {
    state.tables.blog_tags.push({ id: 'tag-old', slug: 'gammal', name: 'Resor', sort_order: 1 });
    await importBlog(parseWxrText(XML), { lang: 'en', keepStatus: false });
    expect(state.tables.blog_tags).toHaveLength(2);
    expect(state.tables.blog_post_tags.map((l) => l.tag_id)).toEqual(expect.arrayContaining(['tag-old', 'tag-mat']));
  });

  it('tags are imported without a language before the migration', async () => {
    state.noTagLanguage = true;
    await importBlog(parseWxrText(XML), { lang: 'en', keepStatus: false });
    expect(state.tables.blog_tags.map((t) => t.slug)).toEqual(['mat', 'resor']);
    expect(state.tables.blog_tags[1]).not.toHaveProperty('lang');
    expect(state.tables.blog_post_tags).toHaveLength(2);
  });

  it('uploads the same image once when it exists on several paths in the zip', async () => {
    const xml = XML.replace(
      '<img src="https://old/b.jpg">',
      '<img src="https://old/wp-content/uploads/2020/01/kopia.png">',
    );
    const uploads = indexUploadsZip(zipSync({ 'uploads/2019/05/a.png': PNG, 'uploads/2020/01/kopia.png': PNG }));
    const res = await importBlog(parseWxrText(xml), { lang: 'sv', keepStatus: false, uploads });

    expect(res.imported).toBe(2);
    expect(res.imagesUploaded).toBe(1);
    expect(res.imagesRemoved).toEqual([]);
    const srcs = [...String(state.tables.blog_posts[1].body).matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);
    expect(srcs).toHaveLength(2);
    expect(srcs[0]).toBe(srcs[1]);
  });

  it('a second run skips already imported posts', async () => {
    const parsed = parseWxrText(XML);
    await importBlog(parsed, { lang: 'sv', keepStatus: true });
    const again = await importBlog(parsed, { lang: 'sv', keepStatus: true });
    expect(again.imported).toBe(0);
    expect(again.skippedExisting).toBe(2);
    expect(state.tables.blog_posts).toHaveLength(3);
    expect(state.tables.blog_posts[1].is_published).toBe(true);
  });

  it('removes what has been created when a post cannot be saved', async () => {
    state.failInsertOn = 'tva-2';
    const uploads = indexUploadsZip(zipSync({ '2019/05/a.png': PNG, 'x.txt': strToU8('x') }));
    await expect(importBlog(parseWxrText(XML), { lang: 'sv', keepStatus: false, uploads })).rejects.toBeTruthy();
    expect(state.tables.blog_posts.map((p) => p.id)).toEqual(['old-1']);
    expect(state.tables.blog_tags.map((t) => t.slug)).toEqual(['mat']);
    expect(state.removedFiles).toEqual(state.uploads);
    expect(state.uploads).toHaveLength(1);
  });

  it('saves author name and source id; recognizes the post on re-import even if it was renamed', async () => {
    const xml = XML.replace('<title>Ett</title>', '<title>Ett</title><dc:creator>anna</dc:creator><guid>https://old/?p=1</guid>')
      .replace('xmlns:wp=', 'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp=');
    const parsed = parseWxrText(xml);
    await importBlog(parsed, { lang: 'sv', keepStatus: false, ownerName: 'Erik' });
    const ett = state.tables.blog_posts.find((p) => p.slug === 'ett')!;
    expect(ett.byline).toBe('anna');
    expect(ett.import_source_id).toBe('https://old/?p=1');
    ett.title = 'Omdöpt';
    ett.slug = 'omdopt';
    const again = await importBlog(parsed, { lang: 'sv', keepStatus: false, ownerName: 'Erik' });
    expect(again.imported).toBe(0);
  });

  it('works before the migration: no new columns are sent', async () => {
    state.noImportColumns = true;
    const res = await importBlog(parseWxrText(XML), { lang: 'sv', keepStatus: false, ownerName: 'Erik' });
    expect(res.imported).toBe(2);
    for (const p of state.tables.blog_posts.slice(1)) {
      expect(p).not.toHaveProperty('byline');
      expect(p).not.toHaveProperty('import_source_id');
    }
  });

  it('creates redirects from the old address and ?p=, does not overwrite own ones', async () => {
    const xml = XML.replace('<wp:post_name>ett</wp:post_name>', '<wp:post_name>ett</wp:post_name><link>https://old.example.com/2019/05/ett/</link><wp:post_id>1</wp:post_id>')
      .replace('<wp:post_name>tva</wp:post_name>', '<wp:post_name>tva</wp:post_name><wp:post_id>2</wp:post_id>');
    const res = await importBlog(parseWxrText(xml), { lang: 'sv', keepStatus: false });
    expect(res.redirectsCreated).toBe(2);
    expect(res.redirectsUnavailable).toBe(false);
    const ett = state.tables.blog_posts.find((p) => p.slug === 'ett')!;
    expect(state.tables.blog_redirects.map((r) => [r.from_path, r.to_path, r.post_id])).toEqual([
      ['/?p=2', '/egen', null], // existing one untouched
      ['/2019/05/ett', '/sv/blog/ett', ett.id],
      ['/?p=1', '/sv/blog/ett', ett.id],
    ]);
  });

  it('the import goes through without the redirects table', async () => {
    state.noRedirectsTable = true;
    const xml = XML.replace('<wp:post_name>ett</wp:post_name>', '<wp:post_name>ett</wp:post_name><wp:post_id>1</wp:post_id>');
    const res = await importBlog(parseWxrText(xml), { lang: 'sv', keepStatus: false });
    expect(res.imported).toBe(2);
    expect(res.redirectsUnavailable).toBe(true);
  });

  it('fetches missing images via edge function when selected', async () => {
    const xml = XML.replace('https://old/b.jpg', 'https://old/b.png');
    const b64 = btoa(String.fromCharCode(...PNG));
    const invokeFetch = vi.fn(async (urls: string[]) => ({
      data: { results: urls.map((url) => ({ url, ok: true, mime: 'image/png', ext: 'png', data: b64 })) },
      error: null,
    }));
    const uploads = indexUploadsZip(zipSync({ 'uploads/2019/05/a.png': PNG }));
    const res = await importBlog(parseWxrText(xml), { lang: 'sv', keepStatus: false, uploads, fetchRemote: true, invokeFetch });
    // Only the image that is missing from the zip is asked for.
    expect(invokeFetch).toHaveBeenCalledWith(['https://old/b.png']);
    expect(res.imagesRemoved).toEqual([]);
    expect(res.remoteFetchUnavailable).toBe(false);
    const ett = state.tables.blog_posts.find((p) => p.slug === 'ett')!;
    expect(ett.body).not.toContain('old/');
  });

  it('without the feature on, missing images are removed as before', async () => {
    const xml = XML.replace('https://old/b.jpg', 'https://old/b.png');
    const invokeFetch = vi.fn(async () => ({ data: null, error: new Error('integration_not_configured') }));
    const res = await importBlog(parseWxrText(xml), { lang: 'sv', keepStatus: false, fetchRemote: true, invokeFetch });
    expect(res.remoteFetchUnavailable).toBe(true);
    expect(res.imagesRemoved).toEqual(['https://old/b.png', 'https://old/wp-content/uploads/2019/05/a-300x200.png']);
  });

  it('does not ask the server unless selected', async () => {
    const invokeFetch = vi.fn();
    await importBlog(parseWxrText(XML), { lang: 'sv', keepStatus: false, invokeFetch });
    expect(invokeFetch).not.toHaveBeenCalled();
  });
});

describe('importBlog: comments from the previous blog', () => {
  const COMMENTS = [['11', '0', '1'], ['12', '11', '1'], ['13', '12', '1'], ['14', '0', 'spam']]
    .map(([id, parent, approved]) => `<wp:comment><wp:comment_id>${id}</wp:comment_id><wp:comment_author>Greta</wp:comment_author>
<wp:comment_author_email>greta@secret.example</wp:comment_author_email><wp:comment_date_gmt>2019-05-02 08:00:00</wp:comment_date_gmt>
<wp:comment_content>text ${id}</wp:comment_content><wp:comment_approved>${approved}</wp:comment_approved><wp:comment_parent>${parent}</wp:comment_parent></wp:comment>`).join('');
  const WITH = XML.replace('<category domain="post_tag"', `${COMMENTS}<category domain="post_tag"`);
  const run = (xml = WITH) => importBlog(parseWxrText(xml), { lang: 'sv', keepStatus: false });
  const saved = () => state.tables.blog_comment_archive ?? [];

  it('saves the approved ones on the new post, first comments before replies and without personal data', async () => {
    const res = await run();
    expect([res.commentsImported, res.commentsUnavailable]).toEqual([3, false]);
    const post = state.tables.blog_posts.find((p) => p.slug === 'ett')!;
    expect('show_comment_archive' in post).toBe(false); // the default (on) applies
    expect(saved().map((c) => [c.source_id, c.body, c.role, c.post_id === post.id])).toEqual([
      ['11', 'text 11', 'reader', true], ['12', 'text 12', 'reader', true], ['13', 'text 13', 'reader', true],
    ]);
    expect(saved().map((c) => c.parent_id)).toEqual([null, saved()[0].id, saved()[0].id]);
    expect(JSON.stringify(state.tables)).not.toMatch(/Greta|secret\.example/);
  });

  it('a new import neither duplicates them nor brings back a deleted one', async () => {
    await run();
    state.tables.blog_comment_archive = saved().slice(1);
    const again = await run();
    expect(again.commentsImported).toBe(0);
    expect(saved().map((c) => c.source_id)).toEqual(['12', '13']);
  });

  it('an archive that was switched off on the post stays off', async () => {
    await run(WITH.replace('<category domain="post_tag"', '<wp:postmeta><wp:meta_key>_openloam_hide_comments</wp:meta_key><wp:meta_value>1</wp:meta_value></wp:postmeta><category domain="post_tag"'));
    expect(state.tables.blog_posts.find((p) => p.slug === 'ett')).toMatchObject({ show_comment_archive: false });
  });

  it('imports the posts without comments before the migration', async () => {
    state.noCommentTable = true;
    const res = await run(WITH.replace('<category domain="post_tag"', '<wp:postmeta><wp:meta_key>_openloam_hide_comments</wp:meta_key><wp:meta_value>1</wp:meta_value></wp:postmeta><category domain="post_tag"'));
    expect([res.imported, res.commentsImported, res.commentsUnavailable]).toEqual([2, 0, true]);
    expect(state.tables.blog_posts.some((p) => 'show_comment_archive' in p)).toBe(false); // the column does not exist either
    expect((await run(XML)).commentsUnavailable).toBe(false);
  });

  it('removes the posts (and with them the comments) when a comment cannot be saved', async () => {
    state.failCommentInsert = true;
    await expect(run()).rejects.toBeTruthy();
    expect(state.tables.blog_posts.map((p) => p.id)).toEqual(['old-1']);
  });
});
