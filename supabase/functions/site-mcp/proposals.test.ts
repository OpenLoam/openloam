// Proposed changes to existing pages and posts. That they are saved next to the original and never in it is
// decided and tested in the database: supabase/tests/mcp_proposals.sql.
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { blocksToChange, changeBlocks } from '../_shared/changeBlocks.ts';
import { putBackKept, takeOutKept } from '../_shared/keptHtml.ts';
import type { Row } from './content.ts';
import { type Deps, handleSiteMcp, type KeyLevels } from './handler.ts';
import type { Original, Proposal } from './proposals.ts';
import { contentSource } from './source.ts';

const MEDIA = 'https://site.test/storage/v1/object/public/media/';
const ID = '00000000-0000-4000-8000-000000000001', OTHER = '00000000-0000-4000-8000-000000000002';
const EMBED = '<iframe src="https://player.mediadelivery.net/SECRET"></iframe>';
const PICTURE = `<img src="${MEDIA}SECRET.webp" alt="A tree" style="width:50%" data-align="left">`;
const RAW = `<div data-type="raw-html" data-html="U0VDUkVU"><div>a</div>${EMBED}</div>`;

/** One of everything that the AI may not write, or may not know of. */
const DOC = {
  v: 2, extra: 'kept',
  blocks: [
    { id: 'hero', type: 'hero', props: { title: 'Welcome', videoUrl: 'https://vimeo.com/SECRET', image: `${MEDIA}SECRET.webp`, align: 'left', future: 1 }, odd: true },
    { id: 'text', type: 'text', props: { html: `<p style="text-align:center">Hello</p>${EMBED}<p>World</p>${PICTURE}` }, variant: { background: 'muted', width: 'wide', glow: 'x' } },
    { id: 'quotes', type: 'quotes', props: { source: 'own', layout: 'cards', items: [{ text: 'One', name: 'SECRET Anna', role: 'SECRET', image: 'SECRET' }, { text: '', name: 'SECRET empty' }, { text: 'Three', name: 'SECRET Bo' }] } },
    { id: 'services', type: 'services', props: { heading: 'HIDDEN' } },
    { id: 'content', type: 'pageContent', props: {} },
    { id: 'film', type: 'video', props: { url: EMBED, title: 'Film' } },
    { id: 'later', type: 'fromTheFuture', props: { a: [1, { b: 'SECRET' }] }, children: [{ x: 1 }] },
    { type: 'cta', props: { heading: 'No id' } },
  ],
};
const REFS = ['hero', 'text', 'quotes', 'services', 'content', 'film', 'later', '#8'];
const keep = (...ids: string[]) => ids.map((id) => ({ id }));
const change = (input: unknown, remove?: unknown, off: string[] = []) => changeBlocks(DOC, input, remove, off, MEDIA);
/** Every block as it is, except the ones given. */
const all = (over: Record<string, Row> = {}) => REFS.map((id) => ({ id, ...over[id] }));

Deno.test('reading for change: ids, settings and what is there, never what the AI may not have', () => {
  const blocks = blocksToChange(DOC, []);
  assertEquals(blocks, [
    { id: 'hero', type: 'hero', title: 'Welcome', hasFilm: true, align: 'left', hasImage: true },
    { id: 'text', type: 'text', html: '<p>Hello</p>[[kept:1]]<p>World</p>[[kept:2]]',
      kept: [{ mark: '[[kept:1]]', what: 'film or other embedded content' }, { mark: '[[kept:2]]', what: 'picture', alt: 'A tree' }], section: { background: 'muted', width: 'wide' } },
    { id: 'quotes', type: 'quotes', source: 'own', layout: 'cards', items: [{ item: 0, text: 'One', hasImage: undefined, hasName: true }, { item: 2, text: 'Three', hasName: true }].map((i) => JSON.parse(JSON.stringify(i))) },
    { id: 'services', type: 'services', heading: 'HIDDEN' },
    { id: 'content', type: 'pageContent', note: 'Only a person can change this block. You can keep, move or remove it.' },
    { id: 'film', type: 'video', hasFilm: true, title: 'Film' },
    { id: 'later', type: 'fromTheFuture', note: 'Only a person can change this block. You can keep, move or remove it.' },
    { id: '#8', type: 'cta', heading: 'No id' },
  ]);
  assertEquals(JSON.stringify(blocks).includes('SECRET'), false);
  assertEquals(JSON.stringify(blocksToChange(DOC, ['services'])).includes('HIDDEN'), false);
});

Deno.test('blocks that are not changed come back exactly as they were, whatever they are', () => {
  const { doc, errors } = change(all());
  assertEquals(errors, []);
  assertEquals(JSON.stringify(doc), JSON.stringify(DOC));
});

Deno.test('only the fields that are sent change; films, names, pictures, unknown fields and the rest stay', () => {
  const { doc, errors } = change(all({
    hero: { title: 'Hi', align: 'standard' },
    text: { html: '<h2>New</h2>[[kept:2]]<p class="x">Middle</p>[[kept:1]]', section: { width: 'narrow' } },
    quotes: { items: [{ item: 2, text: 'Trois' }, { item: 0 }, { text: 'New' }] },
    film: { title: 'Movie' },
  }));
  assertEquals(errors, []);
  const [hero, text, quotes, , , film] = doc.blocks as Row[];
  assertEquals(hero, { ...DOC.blocks[0], props: { ...DOC.blocks[0].props, title: 'Hi', align: 'standard' } });
  assertEquals(text, { id: 'text', type: 'text', props: { html: `<h2>New</h2>${PICTURE}<p>Middle</p>${EMBED}` }, variant: { glow: 'x', width: 'narrow' } });
  // The name follows its quote, and the quote that is not drawn (and so not shown) stays.
  assertEquals((quotes.props as Row).items, [{ text: 'Trois', name: 'SECRET Bo' }, { text: 'One', name: 'SECRET Anna', role: 'SECRET', image: 'SECRET' }, { text: 'New' }, { text: '', name: 'SECRET empty' }]);
  assertEquals(film.props, { url: EMBED, title: 'Movie' });
});

Deno.test('new, moved and removed blocks', () => {
  const { doc, errors } = change([...keep('later', 'film'), { type: 'cta', heading: 'Go', buttonHref: '/courses' }, ...keep('hero', 'content', '#8', 'services')], ['text', 'quotes']);
  assertEquals(errors, []);
  const blocks = doc.blocks as Row[];
  assertEquals(blocks.map((b) => b.type), ['fromTheFuture', 'video', 'cta', 'hero', 'pageContent', 'cta', 'services']);
  assertEquals(blocks[0], DOC.blocks[6]);
  assert(/^b[0-9a-f]{10}$/.test(blocks[2].id as string));
  // A new block may hold a film, in the form of the drafts.
  const film = change([...all(), { type: 'video', url: 'https://youtu.be/dQw4w9WgXcQ' }]);
  assertEquals((film.doc.blocks as { props: Row }[]).at(-1)!.props.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
});

Deno.test('a block of a module that is off is not mentioned, and stays after the block it followed', () => {
  const rest = REFS.filter((r) => r !== 'services');
  const same = change(keep(...rest), undefined, ['services']);
  assertEquals([same.errors, JSON.stringify(same.doc)], [[], JSON.stringify(DOC)]);
  const moved = change(keep('content', 'film', 'later', '#8', 'quotes', 'hero'), ['text'], ['services']);
  assertEquals((moved.doc.blocks as Row[]).map((b) => b.type), ['pageContent', 'video', 'fromTheFuture', 'cta', 'quotes', 'services', 'hero']);
  const gone = change(keep('content', 'film', 'later', '#8'), ['quotes', 'text', 'hero'], ['services']);
  assertEquals((gone.doc.blocks as Row[])[0], DOC.blocks[3]);
  for (const r of [change(keep(...REFS), undefined, ['services']), change(keep(...rest), ['services'], ['services'])]) {
    assertEquals(r.errors.length, 1);
    assertStringIncludes(r.errors[0], 'there is no block with');
  }
});

Deno.test('what the AI may not do is refused with a reason, never dropped', () => {
  const cases: [unknown, unknown, string][] = [
    [all({ hero: { videoUrl: 'https://vimeo.com/123456789' } }), undefined, 'the film of an existing block is kept'],
    [all({ film: { url: '' } }), undefined, 'the film of an existing block is kept'],
    [all({ quotes: { items: [{ item: 0, name: 'Bo' }] } }), undefined, 'name: unknown field'],
    [all({ quotes: { items: [{ text: 'x', name: 'Bo' }] } }), undefined, 'name: unknown field'],
    [all({ quotes: { items: [{ item: 1 }] } }), undefined, 'must be the number of an item'],
    [all({ quotes: { items: [{ item: 0 }, { item: 0 }] } }), undefined, 'must be the number of an item'],
    [all({ quotes: { items: [{ item: 'x' }] } }), undefined, 'must be the number of an item'],
    [all({ quotes: { items: Array(12).fill({ text: 'x' }) } }), undefined, 'at most 12'],
    [all({ content: { text: 'x' } }), undefined, 'only a person can change this block'],
    [all({ later: { a: 1 } }), undefined, 'only a person can change this block'],
    [all({ hero: { future: 2 } }), undefined, 'future: unknown field'],
    [all({ hero: { props: {} } }), undefined, 'props: unknown field'],
    [all({ hero: { variant: {} } }), undefined, 'variant: unknown field'],
    [all({ text: { section: { glow: 'y' } } }), undefined, 'section.glow: unknown field'],
    [all({ hero: { type: 'text' } }), undefined, 'is of the type hero'],
    [all({ hero: { ctaHref: 'javascript:x' } }), undefined, 'must be a path on the site'],
    [all({ hero: { image: 'https://evil.test/x.png' } }), undefined, "the site's own media library"],
    [all({ text: { html: '<p>x</p>[[kept:1]]' } }), undefined, 'each mark'],
    [all({ text: { html: '[[kept:1]][[kept:1]][[kept:2]]' } }), undefined, 'each mark'],
    [all({ text: { html: '[[kept:1]][[kept:2]][[kept:3]]' } }), undefined, 'each mark'],
    [all({ text: { html: `[[kept:1]]<img src="${MEDIA}a.png" alt="[[kept:2]]">` } }), undefined, 'each mark'],
    [all().slice(1), undefined, 'these blocks are missing: hero'],
    [[...all(), { id: 'hero' }], undefined, 'already in the list'],
    [all(), ['hero'], 'also in remove'],
    [[...all(), { id: 'nope' }], undefined, 'there is no block with this id'],
    [[...all(), { id: null, type: 'cta' }], undefined, 'there is no block with this id'],
    [all(), ['nope'], 'there is no block with the id "nope"'],
    [all(), 'hero', 'remove: must be a list'],
    [[...all(), { type: 'pageContent' }], undefined, 'only for the built-in pages'],
    [[...all(), { type: 'campaignHero' }], undefined, 'only for campaign pages'],
    [[...all(), 'x'], undefined, 'must be an object with a type'],
    [[...all(), ...Array(60).fill({ type: 'cta' })], undefined, 'at most 60 blocks'],
    [[], undefined, 'every block of the page'], [undefined, ['hero'], 'every block of the page'],
  ];
  for (const [input, remove, part] of cases) {
    const { errors } = change(input, remove);
    assert(errors.some((e) => e.includes(part)), `${part}: ${JSON.stringify(errors)}`);
  }
});

Deno.test('the marks: whole elements are taken out, and come back only into the text', () => {
  for (const html of [`<p>a</p>${RAW}<p>b</p>`, `${PICTURE}${PICTURE}`, '<!-- <img src=x> --><p>a < b</p>', `<p title="<iframe>">x</p>${EMBED}`, '<p>x', '<iframe src="x">rest', `<div>${RAW}</div>`]) {
    const { html: out, parts } = takeOutKept(html);
    assertEquals(putBackKept(out, parts), html);
    assertEquals(out.includes('SECRET'), false);
  }
  assertEquals(takeOutKept(`<p>a</p>${RAW}<p>b</p>`).html, '<p>a</p>[[kept:1]]<p>b</p>');
  assertEquals(takeOutKept(null), { html: '', parts: [] });
  assertEquals(putBackKept('$& [[kept:1]]', [{ html: '$&$1', what: 'embed' }]), '$& $&$1');
});

const PAGE = (over: Row = {}): Original => ({ base: { title: 'Start', lang: 'sv', seo_title: null, seo_description: 'D', blocks: DOC, ...over }, slug: 'system-start', systemKey: 'start', hasFilm: false });
const POST = (over: Row = {}): Original => ({ base: { title: 'Post', lang: 'en', excerpt: 'E', body: `<p>Old</p>${RAW}`, ...over }, slug: 'post', systemKey: null, hasFilm: true });
const LIVE = { page: { status: 'published', published_at: null, campaign_id: null, system_key: 'start' }, blog: { is_published: true, published_at: null, scheduled_unpublish_at: null } };

function server(levels: Partial<KeyLevels> = {}, over: Partial<Deps> = {}, originals: { page?: Original | null; blog?: Original | null } = {}) {
  const saved: Proposal[] = [];
  const deps = {
    useKey: () => Promise.resolve({ courses: 'none', blog: 'draft', pages: 'draft', design: 'none', unpublished: true, limited: false, ...levels }),
    mediaPrefix: MEDIA, siteUrl: () => Promise.resolve(''), site: () => Promise.resolve({ modulesOff: [], locked: false }),
    page: () => Promise.resolve(LIVE.page), post: () => Promise.resolve(LIVE.blog), pageIn: () => Promise.resolve(null),
    original: (kind: 'page' | 'blog') => Promise.resolve(kind === 'page' ? originals.page ?? PAGE() : originals.blog ?? POST()),
    saveProposal: (p: Proposal) => { saved.push(p); return Promise.resolve('saved'); },
    ...over,
  } as unknown as Deps;
  const call = async (name: string, args: unknown) => {
    const res = await handleSiteMcp(new Request('https://x.test', {
      method: 'POST', headers: { Authorization: `Bearer mcp_${'a1'.repeat(32)}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }), deps);
    const { result, error } = await res.json();
    const texts: string[] = result?.content?.map((c: { text: string }) => c.text) ?? [];
    return { error, isError: result?.isError, text: texts.join('\n'), item: texts.length === 2 ? JSON.parse(texts[0]) : null, body: texts[1] };
  };
  const read = async (kind: 'page' | 'blog_post') => (await call(`get_${kind}_for_change`, { id: ID })).item;
  const page = async (args: Row) => call('propose_page_change', { id: ID, version: (await read('page')).version, note: ' Why ', ...args });
  const post = async (args: Row) => call('propose_blog_post_change', { id: ID, version: (await read('blog_post')).version, note: 'Why', ...args });
  return { saved, call, read, page, post };
}

Deno.test('a text counts with what is put back, so that the site never reads it as empty', () => {
  const embed = `<iframe src="${'x'.repeat(5_000)}"></iframe>`;
  const doc = (html: string) => ({ v: 2, blocks: [{ id: 'i', type: 'imageText', props: { html } }] });
  const errors = (html: string, original: string) => changeBlocks(doc(original), [{ id: 'i', html }], undefined, [], MEDIA).errors;
  const text = (n: number) => `<p>${'a'.repeat(n)}</p>[[kept:1]]`;
  assertEquals(errors(text(14_000), embed), []);
  const [error] = errors(text(16_000), embed);
  assertStringIncludes(error, 'blocks[0].html: at most 20000 characters together with');
  // An original that is over the limit already may stay as long as it was, not longer.
  const long = `<p>${'b'.repeat(16_000)}</p>${embed}`;
  assertEquals([errors(text(16_000), long).length, errors(text(16_001), long).length], [0, 1]);
});

Deno.test('a post counts with what is put back too', async () => {
  const s = server({}, {}, { blog: POST({ body: `<iframe src="${'x'.repeat(50_000)}"></iframe>` }) });
  const r = await s.post({ body: `<p>${'a'.repeat(60_000)}</p>[[kept:1]]` });
  assertEquals([r.isError, s.saved], [true, []]);
  assertStringIncludes(r.text, 'body: at most 100000 characters together with');
});

Deno.test('a proposal for a page: the whole new version and the original it was made from', async () => {
  const s = server();
  const item = await s.read('page');
  assertEquals({ ...item, version: '', textLength: 0 }, { id: ID, version: '', language: 'sv', title: 'Start', systemPage: 'start', seoTitle: null, seoDescription: 'D', textLength: 0 });
  const r = await s.page({ title: ' New  start ', seoDescription: ' ', blocks: all({ hero: { title: 'Hi' } }) });
  assertEquals(r.isError, false);
  assertStringIncludes(r.text, 'Nothing has changed on the site');
  const [{ hash, base, content, ...rest }] = s.saved;
  assertEquals([hash.length, rest], [64, { kind: 'page', id: ID, lang: 'sv', note: 'Why', visible: true }]);
  assertEquals(base, PAGE().base);
  assertEquals([Object.keys(content).sort(), content.title, content.seo_title, content.seo_description], [['blocks', 'seo_description', 'seo_title', 'title'], 'New start', null, null]);
  assertEquals((content.blocks as { blocks: Row[] }).blocks[0].props, { ...DOC.blocks[0].props, title: 'Hi' });
  // Only the texts for search engines: the blocks are not even mentioned.
  await s.page({ seoTitle: 'T' });
  assertEquals(s.saved[1].content, { title: 'Start', seo_title: 'T', seo_description: 'D', blocks: DOC });
});

Deno.test('a proposal for a post: embeds are put back, and the film is not part of it', async () => {
  const s = server();
  const { item, body } = await s.call('get_blog_post_for_change', { id: ID });
  assertEquals([item.hasFilm, item.excerpt, body, item.kept.length], [true, 'E', '<p>Old</p>[[kept:1]]', 1]);
  const r = await s.post({ body: '[[kept:1]]<p onclick="x">New</p><script>x</script>' });
  assertStringIncludes(r.text, 'the attribute onclick');
  assertEquals(s.saved[0].content, { title: 'Post', excerpt: 'E', body: `${RAW}<p>New</p>` });
  for (const field of ['videoUrl', 'language', 'slug', 'is_published', 'published_at', 'tags', 'cover_image_url', 'blocks']) {
    const no = await s.post({ title: 'x', [field]: 'x' });
    assertEquals([no.isError, s.saved.length], [true, 1]);
    assertStringIncludes(no.text, `${field}: unknown field`);
  }
});

Deno.test('another language: from this page, unless the key can see that it exists', async () => {
  const blocks = all({ hero: { title: 'Hello' } });
  const s = server();
  assertEquals((await s.page({ language: 'en', title: 'Home', blocks })).isError, false);
  assertEquals([s.saved[0].lang, s.saved[0].base.lang, s.saved[0].content.title], ['en', 'sv', 'Home']);
  for (const args of [{ language: 'en', blocks }, { language: 'en', title: 'Home' }, { language: 'fi', title: 'Home', blocks }]) assertEquals((await s.page(args)).isError, true);
  const asked: unknown[] = [];
  const existing = (row: Row): Partial<Deps> => ({ pageIn: (...a) => { asked.push(a); return Promise.resolve({ id: OTHER, ...row }); } });
  const visible = await server({}, existing({ ...LIVE.page, status: 'draft' })).page({ language: 'en', title: 'Home', blocks });
  assertStringIncludes(visible.text, OTHER);
  // Without "may read unpublished" a hidden version is not revealed; admin sees that it exists.
  const blind = server({ unpublished: false }, existing({ ...LIVE.page, status: 'draft' }));
  const r = await blind.page({ language: 'en', title: 'Home', blocks });
  assertEquals([r.isError, r.text.includes(OTHER), blind.saved.length], [false, false, 1]);
  assertEquals(asked.map((a) => (a as unknown[])[0]), [true, false]);
});

Deno.test('the original must be the one that was read', async () => {
  const s = server();
  const { version } = await s.read('page');
  const changed = server({}, {}, { page: PAGE({ seo_title: 'Other' }) });
  assertNotEquals((await changed.read('page')).version, version);
  for (const v of [version, 'x']) {
    const r = await changed.page({ version: v, title: 'New' });
    assertEquals([r.isError, changed.saved], [true, []]);
    assertStringIncludes(r.text, 'Read it again');
  }
});

Deno.test('what the key may not read, and campaign pages, cannot be read for change or proposed to', async () => {
  const hidden: [Partial<KeyLevels>, Partial<Deps>][] = [
    [{ unpublished: false }, { page: () => Promise.resolve(null), post: () => Promise.resolve(null) }],
    [{ unpublished: false }, { page: () => Promise.resolve({ ...LIVE.page, status: 'draft' }), post: () => Promise.resolve({ ...LIVE.blog, is_published: false }) }],
    [{ unpublished: false }, { site: () => Promise.resolve({ modulesOff: [], locked: true }) }],
    [{ unpublished: false }, { page: () => Promise.resolve({ ...LIVE.page, campaign_id: ID }), site: () => Promise.resolve({ modulesOff: ['blog'], locked: false }) }],
    [{ unpublished: true }, { original: () => Promise.resolve(null) }],
  ];
  for (const [levels, over] of hidden) {
    const s = server(levels, { ...over, original: over.original ?? (() => { throw new Error('asked for the original'); }) });
    for (const [name, args] of [['get_page_for_change', {}], ['get_blog_post_for_change', {}], ['propose_page_change', { version: 'x', note: 'x' }], ['propose_blog_post_change', { version: 'x', note: 'x' }]] as const) {
      const r = await s.call(name, { id: ID, ...args });
      assertEquals([r.isError, r.text], [true, 'Not found. It may not exist, or it is something the key may not read.']);
    }
    assertEquals(s.saved, []);
  }
});

Deno.test('blocks of a module that is off are hidden from a key without the checkbox, and kept', async () => {
  const s = server({ unpublished: false }, { site: () => Promise.resolve({ modulesOff: ['services'], locked: false }) });
  assertEquals((await s.call('get_page_for_change', { id: ID })).body.includes('HIDDEN'), false);
  assertEquals((await s.page({ title: 'New', blocks: keep(...REFS.filter((r) => r !== 'services')) })).isError, false);
  assertEquals(JSON.stringify(s.saved[0].content.blocks), JSON.stringify(DOC));
});

Deno.test('wrong input is refused before anything is saved', async () => {
  const s = server();
  for (const [args, part] of [
    [{ id: 'x' }, 'id: must be'], [{ version: 5 }, 'version: required'], [{ note: ' ' }, 'note: required'], [{ note: 'x'.repeat(501) }, 'note: required'],
    [{ title: '' }, 'title'], [{ title: 'x'.repeat(201) }, 'title'], [{ seoTitle: 5 }, 'seoTitle'], [{ seoTitle: 'x'.repeat(501) }, 'seoTitle'],
    [{ title: 'a\u0000' }, 'cannot be saved'], [{ title: 'x', remove: ['hero'] }, 'required together with remove'], [{}, 'nothing is different'], [{ blocks: all() }, 'nothing is different'],
    [{ title: 'x', status: 'published' }, 'status: unknown field'], [{ title: 'x', slug: 'x' }, 'slug: unknown field'],
  ] as [Row, string][]) {
    const r = await s.page(args);
    assertEquals(r.isError, true, part);
    assertStringIncludes(r.text, part);
  }
  for (const blocks of [null, [], 'x', { v: 3, blocks: [] }]) {
    const odd = server({}, {}, { page: PAGE({ blocks }) });
    assertStringIncludes((await odd.call('get_page_for_change', { id: ID })).text, 'only a person can change');
  }
  assertEquals(s.saved, []);
});

Deno.test('the answer of the database is passed on, also when it lacks the migration', async () => {
  for (const [outcome, isError, part] of [
    ['replaced', false, 'replaces your earlier one'], ['changed', true, 'Read it again'], ['full', true, 'too many proposals'], ['rate_limited', true, 'last hour'],
    ['not_allowed', true, 'only read'], ['not_found', true, 'nothing with that id'], ['db_outdated', true, 'latest update'], ['odd', true, 'unknown error'],
  ] as const) {
    const r = await server({}, { saveProposal: () => Promise.resolve(outcome) }).post({ title: 'New' });
    assertEquals(r.isError, isError);
    assertStringIncludes(r.text, part);
  }
  const failing = await server({}, { saveProposal: () => Promise.reject(new Error('db secret')) }).post({ title: 'New' });
  assertEquals(failing.error, { code: -32603, message: 'Internal error' });
});

Deno.test('the original is read with explicit columns, never a campaign page, and without the address of the film', async () => {
  const log: string[] = [];
  const row = { title: 'T', lang: 'en', excerpt: null, body: 'x', seo_title: null, seo_description: null, blocks: {}, slug: 's', system_key: 'om', video_url: 'https://SECRET' };
  const client = {
    from: (t: string) => {
      let columns: string[] = [];
      const q: Record<string, unknown> = { maybeSingle: () => Promise.resolve({ data: Object.fromEntries(columns.map((c) => [c, (row as Row)[c]])), error: null }) };
      for (const m of ['eq', 'is', 'or']) q[m] = (...a: unknown[]) => { log.push(`${t}.${m}(${a})`); return q; };
      q.select = (c: string) => { columns = c.split(', '); return q; };
      return q;
    },
    rpc: () => ({}),
  };
  const source = contentSource(client, client);
  assertEquals(await source.original('blog', ID), { base: { title: 'T', lang: 'en', excerpt: null, body: 'x' }, slug: 's', systemKey: null, hasFilm: true });
  assertEquals(await source.original('page', ID), { base: { title: 'T', lang: 'en', seo_title: null, seo_description: null, blocks: {} }, slug: 's', systemKey: 'om', hasFilm: false });
  assert(log.includes('pages.is(campaign_id,)'));
  log.length = 0;
  await source.pageIn(false, { slug: 's', systemKey: null }, 'sv');
  assertEquals(log.slice(0, 2), ['pages.is(campaign_id,)', 'pages.eq(status,published)']);
  assert(log.includes('pages.is(system_key,)') && log.includes('pages.eq(slug,s)') && log.includes('pages.eq(lang,sv)'));
});
