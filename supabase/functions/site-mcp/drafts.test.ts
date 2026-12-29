// The draft tools. Which rows may be changed is decided and tested in the database:
// supabase/tests/mcp_drafts.sql.
import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { cleanDraftHtml, isMediaAddress, isSafeLink } from '../_shared/draftHtml.ts';
import { checkBlocks, MAX_BLOCKS } from '../_shared/draftBlocks.ts';
import { callDraftTool, type DraftKind, MAX_BODY_HTML, MAX_DRAFT_REQUEST, type SavedDraft } from './drafts.ts';
import { type Deps, handleSiteMcp, type KeyLevels } from './handler.ts';

const MEDIA = 'https://site.test/storage/v1/object/public/media/';
const ID = '00000000-0000-4000-8000-000000000001';
const HASH = 'h'.repeat(64);

type Saved = [string, DraftKind, string | null, Record<string, unknown>, boolean];
function setup(answer: SavedDraft = { outcome: 'created', id: ID, slug: 's' }) {
  const saved: Saved[] = [];
  const deps = { mediaPrefix: MEDIA, saveDraft: (...a: Saved) => { saved.push(a); return Promise.resolve(answer); } };
  const save = async (kind: DraftKind, args: unknown) => {
    const r = await callDraftTool(kind, args, HASH, deps, () => Promise.resolve(true));
    return { isError: r.isError, text: r.content.map((c) => c.text).join('\n') };
  };
  return { saved, save };
}
const post = (over: Record<string, unknown> = {}) => ({ title: ' My  post ', language: 'en', body: '<p>Hello</p>', ...over });
const page = (blocks: unknown, over: Record<string, unknown> = {}) => ({ title: 'My page', language: 'sv', blocks, ...over });

Deno.test('a blog draft: only the content is sent on, sanitised, with an address from the title', async () => {
  const s = setup();
  const r = await s.save('blog', post({ title: ' Hej  på Åland! ', excerpt: ' Kort ', body: '<h2 class="x" onclick="a()">Hi</h2><script>alert(1)</script><p>Text</p>' }));
  assertEquals(s.saved, [[HASH, 'blog', null, { title: 'Hej på Åland!', slug: 'hej-pa-aland', lang: 'en', excerpt: 'Kort', body: '<h2>Hi</h2><p>Text</p>' }, false]]);
  assertEquals(r.isError, false);
  for (const part of [ID, 'Visitors cannot see it', '<script> with its content', 'the attribute onclick']) assertStringIncludes(r.text, part);
});

Deno.test('a page draft: blocks get ids and the format of the site', async () => {
  const s = setup();
  await s.save('page', page([{ type: 'text', html: '<p>A</p>', section: { background: 'muted' } }, { type: 'cta', heading: 'Go', buttonHref: '/kurser' }], { seoTitle: 'T', id: ID }));
  const [, kind, id, draft] = s.saved[0];
  const { blocks } = draft.blocks as { blocks: { id: string }[] };
  assertEquals([kind, id, draft.slug, draft.seo_title, draft.seo_description], ['page', ID, 'my-page', 'T', null]);
  assert(blocks.every((b) => /^b[0-9a-f]{10}$/.test(b.id)) && blocks[0].id !== blocks[1].id);
  assertEquals(blocks.map(({ id: _, ...b }) => b), [
    { type: 'text', props: { html: '<p>A</p>' }, variant: { background: 'muted' } },
    { type: 'cta', props: { heading: 'Go', buttonHref: '/kurser' } },
  ]);
});

Deno.test('nothing that would publish, schedule or feature a draft can be sent', async () => {
  for (const field of ['is_published', 'published', 'status', 'published_at', 'scheduled_publish_at', 'show_on_homepage', 'system_key', 'campaign_id', 'cover_image_url', 'video_url', 'constructor', '__proto__x']) {
    for (const [kind, args] of [['blog', post({ [field]: true })], ['page', page([{ type: 'cta' }], { [field]: 'published' })]] as const) {
      const s = setup();
      const r = await s.save(kind, args);
      assertEquals([r.isError, s.saved], [true, []]);
      assertStringIncludes(r.text, `${field}: unknown field`);
    }
  }
});

Deno.test('wrong or too large content is refused, and nothing is saved', async () => {
  const cases: [DraftKind, unknown, string][] = [
    ['blog', null, 'title: required'],
    ['blog', post({ title: 'x'.repeat(201) }), 'title: required'],
    ['blog', post({ body: '' }), 'body: is empty'],
    ['blog', post({ body: '<script>x</script>' }), 'body: is empty'],
    ['blog', post({ body: 'x'.repeat(MAX_BODY_HTML + 1) }), 'at most 100000'],
    ['blog', post({ body: '<'.repeat(MAX_BODY_HTML / 2) }), 'at most 100000'],
    ['blog', post({ excerpt: 'x'.repeat(501) }), 'excerpt: text of at most 500'],
    ['blog', post({ language: 'fi' }), 'language'],
    ['blog', post({ id: "x' or 1=1" }), 'id: must be'],
    ['blog', post({ id: null }), 'id: must be'],
    ['blog', post({ slug: 'Not ok' }), 'slug'],
    ['blog', post({ title: 'a\u0000b' }), 'characters that cannot be saved'],
    ['blog', post({ body: '<p>\ud800</p>' }), 'characters that cannot be saved'],
    ['page', page([{ type: 'cta' }], { slug: 'system-start' }), 'must not begin with'],
    ['page', page([{ type: 'cta' }], { title: 'Kampanj våren' }), 'must not begin with'],
    ['page', page([]), 'list of 1 to 60'],
    ['page', page('x'), 'list of 1 to 60'],
    ['page', page(Array(MAX_BLOCKS + 1).fill({ type: 'cta' })), 'list of 1 to 60'],
    ['page', page(Array(3).fill({ type: 'text', html: 'x'.repeat(90_000) })), 'too large'],
  ];
  for (const [kind, args, part] of cases) {
    const s = setup();
    const r = await s.save(kind, args);
    assertEquals([r.isError, s.saved], [true, []], part);
    assertStringIncludes(r.text, part);
  }
});

Deno.test('an unknown block or field is refused with an explanation, never dropped', () => {
  const errors = (...blocks: unknown[]) => checkBlocks(blocks, MEDIA).errors.join('\n');
  assertEquals(errors({ type: 'hero', title: 'A' }), '');
  assertStringIncludes(errors({ type: 'cta' }, { type: 'html', html: '<b>' }), 'blocks[1] (html): unknown block');
  for (const type of ['constructor', '__proto__', 'toString']) assertStringIncludes(errors({ type }), 'unknown block');
  assertStringIncludes(errors({ type: 'pageContent' }), 'built-in pages');
  assertStringIncludes(errors({ type: 'campaignHero' }), 'campaign pages');
  assertStringIncludes(errors('x'), 'must be an object');
  assertStringIncludes(errors({ type: 'cta', children: [] }), 'children: unknown field');
  assertStringIncludes(errors({ type: 'cta', style: 'red' }), 'must be one of');
  assertStringIncludes(errors({ type: 'cta', heading: 5 }), 'must be text');
  assertStringIncludes(errors({ type: 'cta', heading: 'x'.repeat(201) }), 'at most 200');
  assertStringIncludes(errors({ type: 'cta', section: { background: '#ff0000' } }), 'must be one of');
  assertStringIncludes(errors({ type: 'cta', section: { css: 'x' } }), 'unknown field');
  assertStringIncludes(errors({ type: 'hero', section: {} }), 'not used');
  assertStringIncludes(errors({ type: 'faq', items: [{ question: 'Q', html: 'x' }] }), 'items[0].html: unknown field');
  assertStringIncludes(errors({ type: 'faq', items: ['x'] }), 'must be an object');
  assertStringIncludes(errors({ type: 'faq', items: Array(51).fill({}) }), 'at most 50');
  // Left to a person: whose words a quote is.
  assertStringIncludes(errors({ type: 'quotes', items: [{ text: 'So good', name: 'Anna' }] }), 'name: unknown field');
});

Deno.test('links and pictures', () => {
  for (const ok of ['https://a.se/x?a=1&amp;b=2', 'http://a.se', '/kurser', '/', '#top', 'mailto:a@b.test']) assert(isSafeLink(ok), ok);
  for (const bad of ['', 'javascript:alert(1)', ' javascript:x', 'java\nscript:x', '&#106;avascript:x', 'data:text/html,x', 'vbscript:x', '//evil.test', '/\\evil.test', '/&#47;evil.test', '/\t/evil.test', 'https:evil', `https://a.se/${'x'.repeat(2000)}`]) {
    assert(!isSafeLink(bad), bad);
  }
  for (const ok of [`${MEDIA}a.png`, `${MEDIA}map/en%20bild.webp`]) assert(isMediaAddress(ok, MEDIA), ok);
  for (const bad of ['', 'https://evil.test/a.png', '/a.png', 'data:image/png;base64,x', MEDIA, `${MEDIA}../x`, `${MEDIA}%2e%2e/x`, `${MEDIA}&#46;&#46;/x`, `${MEDIA}a.png?t=1`, `https://site.test@evil.test/storage/v1/object/public/media/a.png`, `https://evil.test/${MEDIA}a.png`]) {
    assert(!isMediaAddress(bad, MEDIA), bad);
  }
  const errors = (block: unknown) => checkBlocks([block], MEDIA).errors.join('\n');
  for (const buttonHref of ['javascript:x', '//evil.test', 'http://a.se', '/\\x', 'https://a.se/"x']) assertStringIncludes(errors({ type: 'cta', buttonHref }), 'buttonHref: must be');
  assertStringIncludes(errors({ type: 'gallery', images: [{ image: `${MEDIA}a.png`, alt: 'x', href: 'javascript:x' }] }), 'images[0].href: must be');
  assertStringIncludes(errors({ type: 'imageText', image: 'https://evil.test/pixel.gif', alt: 'x' }), 'own media library');
  assertStringIncludes(errors({ type: 'gallery', images: [{ image: 'https://evil.test/pixel.gif', alt: 'x' }] }), 'own media library');
  assertStringIncludes(errors({ type: 'imageText', image: `${MEDIA}a.png`, alt: ' ' }), 'needs an alt text');
  assertStringIncludes(errors({ type: 'gallery', images: [{ image: `${MEDIA}a.png` }] }), 'needs an alt text');
  assertStringIncludes(errors({ type: 'text', html: '<a href="javascript:x">a</a>' }), 'is not allowed');
  assertEquals(errors({ type: 'imageText', image: `${MEDIA}a.png`, alt: 'A tree' }), '');
});

// Which addresses are accepted is tested in src/test/videoAddress.test.ts, which compares the two copies of the rule.
Deno.test('films: built again from their ids, in blocks and on a post', async () => {
  const s = setup();
  await s.save('page', page([{ type: 'hero', videoUrl: 'https://youtu.be/dQw4w9WgXcQ?si=x' }, { type: 'video', url: 'https://player.vimeo.com/video/123456789?h=0a1b2c3d4e&autoplay=1' }, { type: 'video', url: '' }]));
  const { blocks } = s.saved[0][3].blocks as { blocks: { props: unknown }[] };
  assertEquals(blocks.map((b) => b.props), [{ videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, { url: 'https://vimeo.com/123456789/0a1b2c3d4e' }, { url: '' }]);
  await s.save('blog', post({ videoUrl: 'https://iframe.mediadelivery.net/play/12345/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b?autoplay=true' }));
  assertEquals(s.saved[1][3].video_url, 'https://player.mediadelivery.net/embed/12345/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b');
});

Deno.test('any other film address is refused, and nothing is saved', async () => {
  for (const address of ['https://evil.test/film.mp4', 'http://youtu.be/dQw4w9WgXcQ', '<iframe src="https://vimeo.com/123456789"></iframe>', 'https://vimeo.com.evil.test/123456789', ' ', 5, null]) {
    for (const [kind, args, at] of [
      ['blog', post({ videoUrl: address }), '- videoUrl: must be'],
      ['page', page([{ type: 'video', url: address }]), 'blocks[0].url: must be'],
      ['page', page([{ type: 'hero', videoUrl: address }]), 'blocks[0].videoUrl: must be'],
    ] as const) {
      const s = setup();
      const r = await s.save(kind, args);
      assertEquals([r.isError, s.saved], [true, []], String(address));
      assertStringIncludes(r.text, at);
    }
  }
});

Deno.test('a post without a film is saved as before the migration, and one with a film is refused with a reason', async () => {
  for (const args of [post(), post({ videoUrl: '' })]) {
    const s = setup();
    await s.save('blog', args);
    assertEquals('video_url' in s.saved[0][3], false);
  }
  const old = setup({ outcome: 'invalid' });
  const r = await old.save('blog', post({ videoUrl: 'https://vimeo.com/123456789' }));
  assertEquals(r.isError, true);
  assertStringIncludes(r.text, 'Nothing was saved');
  assertStringIncludes(r.text, 'needs its latest update');
  assert(!(await old.save('blog', post())).text.includes('update'));
});

Deno.test('HTML is rebuilt from a short list of tags', () => {
  const clean = (html: string) => cleanDraftHtml(html, MEDIA);
  assertEquals(clean('<P STYLE="x">a <b>b</b> &amp; c < d > e</P>').html, '<p>a <b>b</b> &amp; c &lt; d &gt; e</p>');
  assertEquals(clean('<div data-type="raw-html" data-html="PHNjcmlwdD4="><p>x</p></div>').html, '<p>x</p>');
  for (const html of ['<script>x', '<svg><p>x</p></svg>', '<iframe src="https://evil.test"></iframe>', '<style>*{}</style>', '<!-- x -->', '<math><mi>x</mi></math>', '<form action="/x"><input name="a"></form>', '<object data="x"></object>']) {
    const r = clean(html);
    assertEquals([r.html, r.errors, r.removed.length > 0], ['', [], true], html);
  }
  assertEquals(clean('<p title="><img src=x onerror=alert(1)>">x</p>').html, '<p>x</p>');
  assertEquals(clean(`<a href='https://a.se/"><script>'>x</a>`).errors.length, 1);
  assertEquals(clean('<td colspan="2" rowspan="x">').html, '<td colspan="2">');
  // A picture elsewhere would let that server see every visitor.
  for (const src of ['https://evil.test/pixel.gif', '//evil.test/x.gif', 'data:image/gif;base64,x', '']) assertEquals(clean(`<img src="${src}" alt="x">`).errors.length > 0, true, src);
  assertStringIncludes(clean(`<img src="${MEDIA}a.png">`).errors[0], 'alt text');
  assertEquals(clean(`<img onerror=x srcset="https://evil.test/a 2x" src="${MEDIA}a.png" alt="A &quot;b&quot;">`).html, `<img src="${MEDIA}a.png" alt="A &quot;b&quot;">`);
  // Clean text is not changed by a second pass.
  const once = clean('<h2>A</h2><p>b < c &lt; "d" <a href="/x">e</a></p>').html;
  assertEquals(clean(once).html, once);
});

Deno.test('the answer of the database is passed on', async () => {
  for (const [outcome, part] of [['updated', 'Changed the draft'], ['copied', 'The original was not changed']]) {
    const r = await setup({ outcome, id: ID, slug: 's' }).save('blog', post({ id: ID }));
    assertEquals(r.isError, false);
    assertStringIncludes(r.text, part);
  }
  for (const [outcome, part] of [
    ['invalid_key', 'no longer valid'], ['not_allowed', 'only read'], ['rate_limited', 'last hour'], ['too_large', 'too large'],
    ['invalid', 'not accepted'], ['not_found', 'nothing with that id'], ['full', 'waiting'], ['something_else', 'unknown error'],
  ]) {
    const r = await setup({ outcome }).save('page', page([{ type: 'cta' }]));
    assertEquals(r.isError, true);
    assertStringIncludes(r.text, part);
  }
});

function server(levels: Partial<KeyLevels>, saveDraft: Deps['saveDraft'], over: Partial<Deps> = {}) {
  const deps = {
    useKey: () => Promise.resolve({ courses: 'none', blog: 'none', pages: 'none', design: 'none', unpublished: false, limited: false, ...levels }),
    mediaPrefix: MEDIA, saveDraft, siteUrl: () => Promise.resolve(''), ...over,
  } as unknown as Deps;
  return async (method: string, params?: unknown) => {
    const res = await handleSiteMcp(new Request('https://x.test', {
      method: 'POST', headers: { Authorization: `Bearer mcp_${'a1'.repeat(32)}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }), deps);
    return { status: res.status, body: await res.json() };
  };
}

Deno.test('only the level draft reaches the tool, for its own area', async () => {
  let calls = 0;
  const save = () => { calls++; return Promise.resolve({ outcome: 'created', id: ID, slug: 's' }); };
  const blog = { name: 'save_blog_draft', arguments: post() }, pages = { name: 'save_page_draft', arguments: page([{ type: 'cta' }]) };
  for (const [levels, params] of [
    [{ blog: 'read', pages: 'draft' }, blog], [{ blog: 'draft', pages: 'read' }, pages], [{ blog: 'none' }, blog], [{ design: 'draft', courses: 'read' }, pages],
  ] as const) {
    assertEquals((await server(levels, save)('tools/call', params)).body.error, { code: -32602, message: 'Unknown tool' });
  }
  assertEquals((await server({ blog: 'draft', limited: true }, save)('tools/call', blog)).status, 429);
  assertEquals(calls, 0);
  assertEquals((await server({ blog: 'draft' }, save)('tools/call', blog)).body.result.isError, false);
  assertEquals((await server({ pages: 'draft' }, save)('tools/call', pages)).body.result.isError, false);
  assertEquals(calls, 2);
  // An error in the database gives no details.
  const failing = await server({ blog: 'draft' }, () => Promise.reject(new Error('db secret')))('tools/call', blog);
  assertEquals(failing.body.error, { code: -32603, message: 'Internal error' });
});

Deno.test('without the checkbox a save says no more about a row than reading it does', async () => {
  const open = { modulesOff: [] as string[], locked: false };
  const livePost = { is_published: true, published_at: null, scheduled_unpublish_at: null };
  const livePage = { status: 'published', published_at: null, campaign_id: null, system_key: null };
  const visible = async (unpublished: boolean, site: typeof open, row: Record<string, unknown> | null, kind: 'blog' | 'page' = 'blog') => {
    const seen: boolean[] = [];
    const s = server({ blog: 'draft', pages: 'draft', unpublished }, (_h, _k, _i, _d, v) => { seen.push(v); return Promise.resolve({ outcome: 'not_found' }); }, {
      site: () => Promise.resolve(site),
      post: (all) => { assertEquals(all, false); return Promise.resolve(row); },
      page: (all) => { assertEquals(all, false); return Promise.resolve(row); },
    });
    await s('tools/call', kind === 'blog' ? { name: 'save_blog_draft', arguments: post({ id: ID }) } : { name: 'save_page_draft', arguments: page([{ type: 'cta' }], { id: ID }) });
    return seen;
  };
  assertEquals(await visible(false, open, livePost), [true]);
  assertEquals(await visible(false, open, livePage, 'page'), [true]);
  assertEquals(await visible(false, open, null), [false]);
  assertEquals(await visible(false, { ...open, locked: true }, livePost), [false]);
  assertEquals(await visible(false, { ...open, locked: true }, livePage, 'page'), [false]);
  assertEquals(await visible(false, { ...open, modulesOff: ['blog'] }, livePost), [false]);
  assertEquals(await visible(false, { ...open, modulesOff: ['courses'] }, { ...livePage, system_key: 'kurser' }, 'page'), [false]);
  assertEquals(await visible(false, open, { ...livePage, campaign_id: ID }, 'page'), [false]);
  assertEquals(await visible(true, { ...open, locked: true }, null), [true]);
  // If that cannot be checked, nothing is saved.
  let saved = 0;
  const failing = server({ blog: 'draft' }, () => { saved++; return Promise.resolve({ outcome: 'created' }); }, { site: () => Promise.reject(new Error('db secret')) });
  assertEquals((await failing('tools/call', { name: 'save_blog_draft', arguments: post({ id: ID }) })).body.error, { code: -32603, message: 'Internal error' });
  assertEquals(saved, 0);
});

Deno.test('long texts are only accepted from a key that may leave drafts, and only so long', async () => {
  const save = () => Promise.resolve({ outcome: 'created', id: ID, slug: 's' });
  const call = (body: string) => ['tools/call', { name: 'save_blog_draft', arguments: post({ body }) }] as const;
  assertEquals((await server({ blog: 'draft' }, save)(...call(`<p>${'x'.repeat(50_000)}</p>`))).body.result.isError, false);
  assertEquals((await server({ blog: 'read' }, save)(...call('x'.repeat(50_000)))).status, 413);
  assertEquals((await server({ blog: 'draft' }, save)(...call('x'.repeat(MAX_DRAFT_REQUEST)))).status, 413);
});

Deno.test('the instructions say what the key may do', async () => {
  const say = async (l: Partial<KeyLevels>) => (await server(l, () => Promise.reject())('initialize', {})).body.result.instructions;
  assertStringIncludes(await say({ blog: 'draft' }), 'never publish');
  assertStringIncludes(await say({ blog: 'read' }), 'only be read, not changed');
});

Deno.test('the languages are those the site offers', async () => {
  const saved: Record<string, unknown>[] = [];
  const save = (_h: string, _k: DraftKind, _i: string | null, draft: Record<string, unknown>) => { saved.push(draft); return Promise.resolve({ outcome: 'created', id: ID }); };
  const offered = (over: Partial<Deps>) => server({ blog: 'draft', pages: 'draft' }, save, over);
  const es = offered({ languages: () => Promise.resolve(['en', 'es']) });
  const tools = (await es('tools/list')).body.result.tools as { name: string; inputSchema: { properties: { language?: { enum: string[] } } } }[];
  for (const name of ['save_blog_draft', 'save_page_draft', 'propose_page_change']) {
    assertEquals(tools.find((t) => t.name === name)?.inputSchema.properties.language?.enum, ['en', 'es']);
  }
  const call = async (s: typeof es, language: string) => (await s('tools/call', { name: 'save_blog_draft', arguments: post({ language }) })).body.result.isError;
  assertEquals([await call(es, 'es'), await call(es, 'sv')], [false, true]);
  assertEquals(saved.map((d) => d.lang), ['es']);
  // A failing read gives the installed languages, never an error for the whole key.
  assertEquals(await call(offered({ languages: () => Promise.reject(new Error('db')) }), 'en'), false);
});
