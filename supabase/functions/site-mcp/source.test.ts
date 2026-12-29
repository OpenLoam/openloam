import { assertEquals, assertRejects } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { INSTALLED } from './drafts.ts';
import { contentSource } from './source.ts';

/** Records the calls of a supabase-js client. */
function client(log: string[]) {
  const chain = (path: string): unknown => new Proxy({}, {
    get: (_t, name) => name === 'then'
      ? (ok: (v: unknown) => void) => { log.push(path); ok({ data: name === 'then' && path.includes('maybeSingle') ? { id: 'x', modules: { courses: {} } } : [], error: null }); }
      : (...args: unknown[]) => chain(`${path}.${String(name)}(${args.map((a) => JSON.stringify(a)).join(',')})`),
  });
  return { from: (t: string) => chain(`from(${t})`), rpc: (f: string, a: unknown) => chain(`rpc(${f},${JSON.stringify(a)})`) };
}
async function everything(all: boolean) {
  const service: string[] = [], visitor: string[] = [];
  const s = contentSource(client(service), client(visitor), () => 'NOW');
  await s.courses(all, 0, 50); await s.course(all, 'x'); await s.lesson(all, 'x');
  await s.posts(all, 0, 50); await s.post(all, 'x'); await s.pages(all, 0, 50); await s.page(all, 'x');
  return { service, visitor };
}

Deno.test('without the checkbox every content query uses the anon key and filters on what is public', async () => {
  const { service, visitor } = await everything(false);
  assertEquals(service, []);
  for (const q of visitor) {
    if (q.startsWith('from(courses)')) assertEquals([q.includes('eq("is_published",true)'), q.includes('eq("listed",true)')], [true, true]);
    if (q.startsWith('from(lessons)')) assertEquals([q.includes('eq("is_free_preview",true)'), q.includes('or("content_type.is.null,content_type.neq.coaching")')], [true, true]);
    if (q.startsWith('from(blog_posts)')) assertEquals([q.includes('eq("is_published",true)'), q.includes('published_at.lte.NOW'), q.includes('scheduled_unpublish_at.gt.NOW')], [true, true, true]);
    if (q.startsWith('from(pages)')) assertEquals([q.includes('eq("status","published")'), q.includes('published_at.lte.NOW')], [true, true]);
  }
});

Deno.test('explicit columns, and none of the ones that are kept from the AI', async () => {
  const { service, visitor } = await everything(true);
  assertEquals(visitor, []);
  const queries = [...service, ...(await everything(false)).visitor];
  assertEquals(queries.length > 10, true);
  // The one exception: a single post, where source.ts turns the address of the film into has_film (tested below).
  const onePost = (q: string) => q.startsWith('from(blog_posts)') && q.includes('maybeSingle') ? q.replace(', body, video_url"', ', body"') : q;
  for (const q of queries.map(onePost)) {
    assertEquals(/\*|price|coaching|webinar|video|attachment|discord|author|byline|created_by|reflection|trailer|cover|import_source/.test(q.replace('content_type.neq.coaching', '')), false, q);
    if (q.startsWith('from(pages)')) assertEquals(q.includes('is("campaign_id",null)'), true);
  }
});

Deno.test('of a post\'s film only has_film leaves the queries, never the address', async () => {
  for (const [video_url, has_film] of [['https://SECRET', true], ['', false], [' ', false], [null, false]]) {
    const answer = Promise.resolve({ data: { id: 'x', video_url }, error: null });
    const q: Record<string, unknown> = { maybeSingle: () => answer };
    for (const m of ['select', 'eq', 'or']) q[m] = () => q;
    const c = { from: () => q, rpc: () => q };
    for (const all of [true, false]) assertEquals(await contentSource(c, c).post(all, 'x'), { id: 'x', has_film });
  }
});

Deno.test('a failing read of the site settings is an error, not "open and everything on"', async () => {
  const answer = Promise.resolve({ data: null, error: { message: 'down' } });
  const broken = { from: () => ({ select: () => ({ in: () => answer }) }), rpc: () => answer };
  await assertRejects(() => contentSource(broken, broken).site(), Error, 'down');
});

Deno.test('the languages of the site: only installed ones, and all of them when the setting is missing or broken', async () => {
  const languages = (value: string | null) => {
    const answer = Promise.resolve({ data: value === null ? [] : [{ value }], error: null });
    const c = { from: () => ({ select: () => ({ in: () => answer }) }), rpc: () => answer };
    return contentSource(c, c).languages();
  };
  assertEquals(await languages('{"v":1,"enabled":["en","xx"]}'), ['en']);
  for (const v of [null, 'broken', '{"v":2,"enabled":["en"]}', '{"v":1,"enabled":[]}', '{"v":1,"enabled":["xx"]}']) assertEquals(await languages(v), INSTALLED);
});
