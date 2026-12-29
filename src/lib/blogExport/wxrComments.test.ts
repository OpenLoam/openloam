import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { commentToText, MAX_COMMENT_CHARS } from './wxrComments';
import { parseWxrText } from './wxrImport';
import { buildWxr } from './wxr';
import type { BlogPostExport } from './types';

/** Personal data that must not come out of the parser in any form. */
const PRIVATE = ['Greta Hemlig', 'greta@secret.example', '203.0.113.77', 'greta-blog.example', 'SecretBrowser/9', 'akismet-secret'];

type C = { id?: string; parent?: string; approved?: string; type?: string; user?: string; text?: string; date?: string };
const comment = (c: C = {}) => `<wp:comment>
${c.id === undefined ? '' : `<wp:comment_id>${c.id}</wp:comment_id>`}
<wp:comment_author><![CDATA[Greta Hemlig]]></wp:comment_author>
<wp:comment_author_email><![CDATA[greta@secret.example]]></wp:comment_author_email>
<wp:comment_author_url>https://greta-blog.example</wp:comment_author_url>
<wp:comment_author_IP><![CDATA[203.0.113.77]]></wp:comment_author_IP>
<wp:comment_agent>SecretBrowser/9</wp:comment_agent>
<wp:comment_date_gmt><![CDATA[${c.date ?? '2019-05-02 08:00:00'}]]></wp:comment_date_gmt>
<wp:comment_content><![CDATA[${c.text ?? `text ${c.id}`}]]></wp:comment_content>
<wp:comment_approved><![CDATA[${c.approved ?? '1'}]]></wp:comment_approved>
<wp:comment_type><![CDATA[${c.type ?? ''}]]></wp:comment_type>
<wp:comment_parent>${c.parent ?? '0'}</wp:comment_parent>
${c.user === undefined ? '' : `<wp:comment_user_id>${c.user}</wp:comment_user_id>`}
<wp:commentmeta><wp:meta_key>akismet-secret</wp:meta_key><wp:meta_value>Greta Hemlig</wp:meta_value></wp:commentmeta>
</wp:comment>`;

const file = (comments: string, authors = '<wp:author><wp:author_id>7</wp:author_id><wp:author_login>anna</wp:author_login></wp:author>', creator = 'anna') =>
  `<rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><wp:wxr_version>1.2</wp:wxr_version>${authors}
<item><title>P</title><dc:creator>${creator}</dc:creator><wp:post_name>p</wp:post_name><wp:status>publish</wp:status><wp:post_type>post</wp:post_type>${comments}</item>
</channel></rss>`;
const parse = (comments: C[], ...rest: [string?, string?]) => parseWxrText(file(comments.map(comment).join('\n'), ...rest));
/** `id<parent` per comment. */
const tree = (comments: C[]) => parse(comments).posts[0].comments.map((c) => (c.parentSourceId ? `${c.sourceId}<${c.parentSourceId}` : c.sourceId));

describe('comments in WXR: what comes along', () => {
  it('never reads name, email, address, IP or user agent, and logs nothing', () => {
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const parsed = parse([{ id: '1' }, { id: '2', approved: 'spam' }, { id: '3', type: 'pingback' }, { id: '4', text: 'x'.repeat(20_000) }]);
    const out = JSON.stringify(parsed);
    for (const secret of PRIVATE) expect(out).not.toContain(secret);
    expect(Object.keys(parsed.posts[0].comments[0]).sort()).toEqual(['date', 'parentSourceId', 'role', 'sourceId', 'text']);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it('takes only approved ordinary comments with a text and counts the rest', () => {
    const parsed = parse([
      { id: '1' }, { id: '2', type: 'comment' }, { id: '3', approved: '0' }, { id: '4', approved: 'spam' }, { id: '5', approved: 'trash' },
      { id: '6', type: 'pingback' }, { id: '7', type: 'trackback' }, { id: '8', type: 'review' }, { id: '9', text: '<img src=x onerror=alert(1)>' },
      { id: '1', text: 'the same number again' },
    ]);
    expect(parsed.posts[0].comments.map((c) => c.sourceId)).toEqual(['1', '2']);
    expect(parsed.commentsSkipped).toBe(8);
  });

  it('dates: UTC, and none for a zero date', () => {
    expect(parse([{ id: '1' }, { id: '2', date: '0000-00-00 00:00:00' }]).posts[0].comments.map((c) => c.date)).toEqual(['2019-05-02T08:00:00.000Z', null]);
  });

  it('comments without a number are kept, each on its own', () => {
    expect(tree([{}, {}])).toEqual(['no-id-1', 'no-id-2']);
  });
});

describe('comments in WXR: role', () => {
  const roles = (...args: Parameters<typeof parse>) => parse(...args).posts[0].comments.map((c) => c.role);
  it('is author only for the logged-in user who wrote the post', () => {
    expect(roles([{ id: '1', user: '7' }, { id: '2', user: '8' }, { id: '3', user: '0' }, { id: '4' }, { id: '5', user: '' }])).toEqual(['author', 'reader', 'reader', 'reader', 'reader']);
  });
  it('a visitor (user 0 or none) is never the author, whatever the author has for an id', () => {
    for (const id of ['<wp:author_id>0</wp:author_id>', '<wp:author_id></wp:author_id>', '']) {
      expect(roles([{ id: '1', user: '0' }, { id: '2', user: '' }, { id: '3' }], `<wp:author>${id}<wp:author_login>anna</wp:author_login></wp:author>`)).toEqual(['reader', 'reader', 'reader']);
    }
    expect(roles([{ id: '1', user: '7' }], undefined, 'someone-else')).toEqual(['reader']);
    expect(roles([{ id: '1', user: '7' }], '', '')).toEqual(['reader']);
  });
});

describe('comments in WXR: threads', () => {
  it('flattens replies to replies under the first comment, in any order', () => {
    expect(tree([{ id: '3', parent: '2' }, { id: '1' }, { id: '2', parent: '1' }, { id: '4', parent: '3' }])).toEqual(['3<1', '1', '2<1', '4<1']);
  });
  it('a missing parent leaves the comment on its own, with its replies under it', () => {
    expect(tree([{ id: '2', parent: '99' }, { id: '3', parent: '2' }])).toEqual(['2', '3<2']);
  });
  it('goes past an unapproved comment to the approved one above it, if there is one', () => {
    expect(tree([{ id: '1' }, { id: '2', parent: '1', approved: 'spam' }, { id: '3', parent: '2' }])).toEqual(['1', '3<1']);
    expect(tree([{ id: '1', approved: '0' }, { id: '2', parent: '1' }, { id: '3', parent: '1' }, { id: '4', parent: '3' }])).toEqual(['2', '3', '4<3']);
  });
  it('cuts circular references', () => {
    expect(tree([{ id: '1', parent: '1' }])).toEqual(['1']);
    expect(tree([{ id: '1', parent: '3' }, { id: '2', parent: '1' }, { id: '3', parent: '2' }, { id: '4', parent: '3' }])).toEqual(['1', '2<1', '3<1', '4<1']);
    expect(tree([{ id: '4', parent: '3' }, { id: '1', parent: '3', approved: '0' }, { id: '2', parent: '1' }, { id: '3', parent: '2' }])).toHaveLength(3);
    expect(tree([{ id: '1', parent: '2', approved: '0' }, { id: '2', parent: '1', approved: '0' }, { id: '3', parent: '1' }])).toEqual(['3']);
  });
  it('a parent is always in the list and always first in its thread', () => {
    // Every way four comments can point to each other, with every choice of approved ones.
    for (let n = 0; n < 5 ** 4 * 16; n++) {
      const list = [1, 2, 3, 4].map((id, i) => ({ id: String(id), parent: String(Math.floor(n / 5 ** i) % 5), approved: (Math.floor(n / 625) >> i) & 1 ? '1' : '0' }));
      if (n % 23) continue; // a sample is enough
      const { comments } = parse(list).posts[0];
      expect(comments).toHaveLength(list.filter((c) => c.approved === '1').length);
      for (const c of comments) if (c.parentSourceId) expect(comments.find((p) => p.sourceId === c.parentSourceId)?.parentSourceId, JSON.stringify(list)).toBeNull();
    }
  });
  it('manages a very long chain', () => {
    const chain = Array.from({ length: 800 }, (_, i) => ({ id: String(800 - i), parent: String(799 - i) }));
    const { comments } = parse(chain).posts[0];
    expect(comments.filter((c) => c.parentSourceId === '1')).toHaveLength(799);
  });
});

describe('commentToText', () => {
  const plain = (s: string) => commentToText(s).text;
  it('strips tags, scripts and attributes', () => {
    expect(plain('Hi <b onclick="x()">there</b><script>alert(1)</script><style>p{}</style><iframe src="https://evil.example">x</iframe>!')).toBe('Hi there!');
    expect(plain('<svg onload=alert(1)><text>no</text></svg>ok')).toBe('ok');
  });
  it('a link becomes its text', () => {
    expect(plain('See <a href="javascript:alert(1)">this</a> and <a href="https://greta-blog.example">my page</a>')).toBe('See this and my page');
  });
  it('keeps line breaks from newlines, br and paragraphs', () => {
    expect(plain('one\r\ntwo<br />three<p>four</p>\n\n\n\n<p>five</p>')).toBe('one\ntwo\nthree\nfour\n\nfive');
    expect(plain('  a \t  b  ')).toBe('a b');
  });
  it('decodes entities once, so escaped markup stays text', () => {
    expect(plain('&lt;script&gt;alert(1)&lt;/script&gt; &amp;amp; 1 &lt; 2 &#8217;')).toBe('<script>alert(1)</script> &amp; 1 < 2 ’');
  });
  it('removes characters the database refuses', () => {
    expect(plain('a&#0;b&#1;c\u0002d')).toBe('a\ufffdbcd');
  });
  it('shortens huge texts, without splitting a character', () => {
    const { text, truncated } = commentToText('😀'.repeat(MAX_COMMENT_CHARS));
    expect(truncated).toBe(true);
    expect(text.length).toBeLessThanOrEqual(MAX_COMMENT_CHARS);
    expect(text).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
    expect(text.endsWith('…')).toBe(true);
    expect(commentToText('<b>x</b>'.repeat(20_000)).truncated).toBe(true);
    expect(commentToText('x'.repeat(MAX_COMMENT_CHARS))).toEqual({ text: 'x'.repeat(MAX_COMMENT_CHARS), truncated: false });
  });
  it('has the same limit as the database', () => {
    const sql = readFileSync(join(__dirname, '../../../supabase/migrations/20261225170000_blog_comment_archive.sql'), 'utf8');
    expect(sql).toContain(`char_length(body) BETWEEN 1 AND ${MAX_COMMENT_CHARS})`);
  });
});

describe('round trip: export ⇒ import', () => {
  const post = (over: Partial<BlogPostExport>): BlogPostExport => ({
    title: 'P', slug: 'p', excerpt: null, body: '<p>x</p>', coverImageUrl: null, videoUrl: null, isPublished: true,
    publishedAt: '2025-03-01T08:30:00.000Z', scheduledPublishAt: null, createdAt: null, updatedAt: null, lang: 'sv', tags: [], byline: null,
    comments: [], hideComments: false, ...over,
  });
  const c = (id: string, over: Partial<BlogPostExport['comments'][number]> = {}) =>
    ({ id, parentId: null, postedAt: '2019-05-02T08:00:00.000Z', role: 'reader' as const, body: `text ${id}`, ...over });
  const build = (posts: BlogPostExport[]) =>
    buildWxr(posts, { siteTitle: 'B', siteUrl: 'https://example.se', authorName: 'Ägaren', readerName: 'Läsare', language: 'sv' });

  it('keeps texts, roles, dates and threads, also for a post with its own author name', () => {
    const tricky = 'a < b & <script>alert(1)</script> &amp; ]]> "q"\n\nnew paragraph';
    const xml = build([
      post({ comments: [c('a', { body: tricky }), c('b', { parentId: 'a', role: 'author' }), c('d', { postedAt: null, parentId: 'deleted' })] }),
      post({ title: 'Q', slug: 'q', byline: 'Berit', hideComments: true, comments: [c('e', { role: 'author' }), c('f')] }),
      post({ title: 'R', slug: 'r' }),
    ]);
    const [p, q, r] = parseWxrText(xml).posts;
    expect(p.comments.map((x) => [x.text, x.role, x.date, x.parentSourceId && 'reply'])).toEqual([
      [tricky, 'reader', '2019-05-02T08:00:00.000Z', null],
      ['text b', 'author', '2019-05-02T08:00:00.000Z', 'reply'],
      ['text d', 'reader', null, null],
    ]);
    expect(p.comments[1].parentSourceId).toBe(p.comments[0].sourceId);
    expect(q.comments.map((x) => x.role)).toEqual(['author', 'reader']);
    expect([p.hideComments, q.hideComments, r.hideComments]).toEqual([false, true, false]);
    expect(r.comments).toEqual([]);
  });

  it('gives neutral author names and no email, address or IP', () => {
    const xml = build([post({ comments: [c('a'), c('b', { role: 'author' })] }), post({ slug: 'q', byline: 'Berit', comments: [c('e', { role: 'author' })] })]);
    expect([...xml.matchAll(/<wp:comment_author>(.*?)<\/wp:comment_author>/g)].map((m) => m[1])).toEqual(['<![CDATA[Läsare]]>', '<![CDATA[Ägaren]]>', '<![CDATA[Berit]]>']);
    expect(xml).not.toMatch(/comment_author_(email|url|IP)|comment_agent/);
  });

  it('a comment that came in with personal data goes out without it', () => {
    const [p] = parse([{ id: '1' }, { id: '2', parent: '1', user: '7' }]).posts;
    const xml = build([post({ comments: p.comments.map((x) => c(x.sourceId, { body: x.text, role: x.role, parentId: x.parentSourceId, postedAt: x.date })) })]);
    for (const secret of PRIVATE) expect(xml).not.toContain(secret);
    expect(parseWxrText(xml).posts[0].comments).toEqual(p.comments);
  });
});
