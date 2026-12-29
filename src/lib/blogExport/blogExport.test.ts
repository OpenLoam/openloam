import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { buildWxr, cdata, wpDate, wxrAuthors } from './wxr';
import { normalizeSlug, parseWpDate, parseWxrText, WxrError } from './wxrImport';
import { autop, convertShortcodes, stripBlockComments, wpContentToHtml } from './wpContent';
import { findInUploads, indexUploadsZip, rewriteImages, stripSizeSuffix, uploadsKey } from './images';
import { importByline, planBlogImport, statusFields } from './importer';
import { buildMarkdownZip, markdownFileName, postToMarkdown } from './markdown';
import { postStatus, type BlogPostExport } from './types';

const MEDIA = 'https://proj.supabase.co/storage/v1/object/public/media/';
const isMedia = (u: string) => u.startsWith(MEDIA);
const NOW = new Date('2026-12-09T12:00:00Z');

function post(over: Partial<BlogPostExport> = {}): BlogPostExport {
  return {
    title: 'Första inlägget',
    slug: 'forsta-inlagget',
    excerpt: 'Kort utdrag',
    body: '<h2>Rubrik</h2><p>Text med <a href="https://example.com">länk</a> och <strong>fetstil</strong>.</p>',
    coverImageUrl: `${MEDIA}blog/omslag.jpg`,
    videoUrl: null,
    isPublished: true,
    publishedAt: '2025-03-01T08:30:00.000Z',
    scheduledPublishAt: null,
    createdAt: '2025-02-28T10:00:00.000Z',
    updatedAt: '2025-03-02T10:00:00.000Z',
    lang: 'sv',
    tags: [{ name: 'Hållbarhet', nameEn: 'Sustainability', slug: 'hallbarhet', lang: null }],
    byline: null,
    comments: [],
    hideComments: false,
    ...over,
  };
}

const WXR_OPTS = { siteTitle: 'Min <blogg> & co', siteUrl: 'https://example.se', authorName: 'Erik', readerName: 'Läsare', language: 'sv' as const, now: NOW };

/** Minimal WXR in WordPress style (classic editor, Gutenberg, pages, attachments). */
function wxr(items: string, extraChannel = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
<title>Gamla bloggen</title>
<wp:wxr_version>1.2</wp:wxr_version>
<wp:base_site_url>https://old.example.com</wp:base_site_url>
<wp:author><wp:author_id>1</wp:author_id><wp:author_login><![CDATA[anna]]></wp:author_login></wp:author>
${extraChannel}
${items}
</channel>
</rss>`;
}

function item(fields: {
  title?: string;
  name?: string;
  type?: string;
  status?: string;
  content?: string;
  excerpt?: string;
  date?: string;
  extra?: string;
  id?: string;
}): string {
  return `<item>
<title>${fields.title ?? 'Ett inlägg'}</title>
<link>https://old.example.com/2019/05/${fields.name ?? 'ett-inlagg'}/</link>
<guid isPermaLink="false">https://old.example.com/?p=${fields.id ?? '1'}</guid>
<content:encoded><![CDATA[${fields.content ?? '<p>Hej</p>'}]]></content:encoded>
<excerpt:encoded><![CDATA[${fields.excerpt ?? ''}]]></excerpt:encoded>
<wp:post_id>${fields.id ?? '1'}</wp:post_id>
<wp:post_date_gmt><![CDATA[${fields.date ?? '2019-05-01 10:00:00'}]]></wp:post_date_gmt>
<wp:post_name><![CDATA[${fields.name ?? 'ett-inlagg'}]]></wp:post_name>
<wp:status><![CDATA[${fields.status ?? 'publish'}]]></wp:status>
<wp:post_type><![CDATA[${fields.type ?? 'post'}]]></wp:post_type>
${fields.extra ?? ''}
</item>`;
}

describe('WXR export', () => {
  it('escapes text and splits ]]> in CDATA', () => {
    expect(cdata('a]]>b')).toBe('<![CDATA[a]]]]><![CDATA[>b]]>');
    const xml = buildWxr([post({ title: 'A & <b>', body: '<p>x]]>y</p>' })], WXR_OPTS);
    expect(xml).toContain('<title>Min &lt;blogg&gt; &amp; co</title>');
    expect(xml).toContain('<title>A &amp; &lt;b&gt;</title>');
    expect(xml).toContain(']]]]><![CDATA[>');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  });

  it('writes status, tags, language and cover as attachment', () => {
    const xml = buildWxr(
      [
        post(),
        post({ slug: 'utkast', isPublished: false, publishedAt: null, coverImageUrl: null, tags: [] }),
        post({ slug: 'senare', isPublished: false, scheduledPublishAt: '2027-01-01T00:00:00Z', coverImageUrl: null }),
      ],
      WXR_OPTS,
    );
    expect(xml).toContain('<wp:status>publish</wp:status>');
    expect(xml).toContain('<wp:status>draft</wp:status>');
    expect(xml).toContain('<wp:status>future</wp:status>');
    expect(xml).toContain('<category domain="post_tag" nicename="hallbarhet"><![CDATA[Hållbarhet]]></category>');
    expect(xml.match(/<wp:tag>/g)).toHaveLength(1);
    expect(xml).toContain('<wp:post_type>attachment</wp:post_type>');
    expect(xml).toContain(`<wp:attachment_url><![CDATA[${MEDIA}blog/omslag.jpg]]></wp:attachment_url>`);
    expect(xml).toContain('<wp:post_date_gmt><![CDATA[2025-03-01 08:30:00]]></wp:post_date_gmt>');
    expect(xml).toContain('<link>https://example.se/sv/blog/forsta-inlagget</link>');
  });

  it('writes the language of a tag only when it has one', () => {
    expect(buildWxr([post()], WXR_OPTS)).not.toContain('<wp:termmeta>');
    const xml = buildWxr([post({ tags: [{ name: 'Mat', nameEn: null, slug: 'mat', lang: 'sv' }] })], WXR_OPTS);
    expect(xml).toMatch(/<wp:termmeta>\s*<wp:meta_key><!\[CDATA\[_openloam_lang\]\]><\/wp:meta_key>\s*<wp:meta_value><!\[CDATA\[sv\]\]>/);
    expect(parseWxrText(xml).posts[0].tags).toEqual([{ name: 'Mat', slug: 'mat' }]);
  });

  it('wpDate and postStatus', () => {
    expect(wpDate(null)).toBe('0000-00-00 00:00:00');
    expect(wpDate('2025-01-02T03:04:05.678Z')).toBe('2025-01-02 03:04:05');
    expect(postStatus(post({ isPublished: false, scheduledPublishAt: '2020-01-01T00:00:00Z' }), NOW)).toBe('draft');
  });
});

describe('round trip WXR → import', () => {
  it('gives the same titles, slugs, tags, dates, status and cover', () => {
    const posts = [
      post(),
      post({ title: 'Utkast', slug: 'utkast', isPublished: false, publishedAt: null, coverImageUrl: null, tags: [] }),
    ];
    const parsed = parseWxrText(buildWxr(posts, WXR_OPTS));
    expect(parsed.posts.map((p) => [p.title, p.slug, p.status])).toEqual([
      ['Första inlägget', 'forsta-inlagget', 'publish'],
      ['Utkast', 'utkast', 'draft'],
    ]);
    expect(parsed.posts[0].tags).toEqual([{ name: 'Hållbarhet', slug: 'hallbarhet' }]);
    expect(parsed.posts[0].date).toBe('2025-03-01T08:30:00.000Z');
    expect(parsed.posts[0].coverUrl).toBe(`${MEDIA}blog/omslag.jpg`);
    expect(parsed.posts[0].excerpt).toBe('Kort utdrag');
    expect(parsed.posts[0].body).toContain('<h2>Rubrik</h2>');
    expect(parsed.posts[0].body).toContain('<a href="https://example.com">länk</a>');
    expect(parsed.pagesSkipped).toBe(0);
    expect(parsed.otherSkipped).toBe(0); // the cover attachment is not counted
  });
});

describe('WXR import: security', () => {
  it('rejects DOCTYPE and ENTITY', () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><rss><channel></channel></rss>`;
    expect(() => parseWxrText(bomb)).toThrowError(WxrError);
    try {
      parseWxrText(bomb);
    } catch (e) {
      expect((e as WxrError).code).toBe('doctype');
    }
  });

  it('rejects broken XML and plain RSS', () => {
    expect(() => parseWxrText('<rss><channel>')).toThrow(/bad_xml/);
    expect(() => parseWxrText('<rss version="2.0"><channel><title>x</title></channel></rss>')).toThrow(/not_wxr/);
  });

  it('sanitizes scripts, event attributes, javascript: links and iframes', () => {
    const parsed = parseWxrText(
      wxr(
        item({
          content:
            '<p onclick="alert(1)">a<script>alert(1)</script></p><a href="javascript:alert(1)">x</a>' +
            '<iframe src="https://evil.example/x"></iframe><iframe src="https://www.youtube.com/embed/abc"></iframe>',
        }),
      ),
    );
    const body = parsed.posts[0].body;
    expect(body).not.toMatch(/script|onclick|javascript:|iframe/i);
  });
});

describe('WXR import: mapping', () => {
  it('skips pages and other types, counts pages', () => {
    const parsed = parseWxrText(
      wxr(
        item({ id: '1' }) +
          item({ id: '2', type: 'page', name: 'om-mig' }) +
          item({ id: '3', type: 'nav_menu_item' }) +
          item({ id: '4', status: 'trash', name: 'slang' }) +
          item({ id: '5', type: 'attachment' }),
      ),
    );
    expect(parsed.posts).toHaveLength(1);
    expect(parsed.pagesSkipped).toBe(1);
    expect(parsed.otherSkipped).toBe(2);
  });

  it('private ones become drafts with a warning, future is kept, multiple authors warn', () => {
    const parsed = parseWxrText(
      wxr(
        item({ id: '1', status: 'private', name: 'privat' }) + item({ id: '2', status: 'future', name: 'snart', date: '2030-01-01 00:00:00' }),
        '<wp:author><wp:author_id>2</wp:author_id></wp:author>',
      ),
    );
    expect(parsed.posts.map((p) => p.status)).toEqual(['draft', 'future']);
    expect(parsed.posts[1].date).toBe('2030-01-01T00:00:00.000Z');
    expect(parsed.warnings.map((w) => w.code).sort()).toEqual(['multiple_authors', 'private_post']);
  });

  it('password-protected posts are always drafts, whatever their status, and keep their date', () => {
    const password = (value: string) => `<wp:post_password><![CDATA[${value}]]></wp:post_password>`;
    const parsed = parseWxrText(
      wxr(
        item({ id: '1', title: 'Secret', extra: password('abc') }) +
          item({ id: '2', title: 'Later', status: 'future', date: '2030-01-01 00:00:00', extra: password('0') }) +
          item({ id: '3', title: 'Spaces', extra: password('  ') }) +
          item({ id: '4', title: 'Open', extra: password('') }),
      ),
    );
    expect(parsed.posts.map((p) => p.status)).toEqual(['draft', 'draft', 'draft', 'publish']);
    expect(parsed.posts.map((p) => p.passwordProtected)).toEqual([true, true, true, false]);
    const rows = parsed.posts.map((p) => statusFields(p, { lang: 'sv', keepStatus: true }));
    expect(rows.map((r) => r.is_published)).toEqual([false, false, false, true]);
    expect(rows.slice(0, 3).every((r) => r.scheduled_publish_at === null)).toBe(true);
    // The original date is kept, but not a future one: it would hide the post after publishing.
    expect(rows.map((r) => r.published_at)).toEqual(['2019-05-01T10:00:00.000Z', null, '2019-05-01T10:00:00.000Z', '2019-05-01T10:00:00.000Z']);
  });

  it('categories and tags become tags, the default category is skipped', () => {
    const parsed = parseWxrText(
      wxr(
        item({
          extra:
            '<category domain="category" nicename="uncategorized"><![CDATA[Uncategorized]]></category>' +
            '<category domain="category" nicename="resor"><![CDATA[Resor]]></category>' +
            '<category domain="post_tag" nicename="resor"><![CDATA[Resor]]></category>' +
            '<category domain="post_tag" nicename="t%c3%a5g"><![CDATA[Tåg]]></category>',
        }),
      ),
    );
    expect(parsed.posts[0].tags).toEqual([
      { name: 'Resor', slug: 'resor' },
      { name: 'Tåg', slug: 'tag' },
    ]);
  });

  it('resolves cover via _thumbnail_id, URL-decodes slug and reads excerpt as text', () => {
    const parsed = parseWxrText(
      wxr(
        item({
          id: '10',
          name: 'r%c3%a4ksm%c3%b6rg%c3%a5s',
          excerpt: '<p>Ett <b>utdrag</b></p>',
          extra: '<wp:postmeta><wp:meta_key><![CDATA[_thumbnail_id]]></wp:meta_key><wp:meta_value><![CDATA[11]]></wp:meta_value></wp:postmeta>',
        }) +
          `<item><title>bild</title><wp:post_id>11</wp:post_id><wp:post_type><![CDATA[attachment]]></wp:post_type>
<wp:attachment_url><![CDATA[https://old.example.com/wp-content/uploads/2019/05/bild.jpg]]></wp:attachment_url></item>`,
      ),
    );
    expect(parsed.posts[0].slug).toBe('raksmorgas');
    expect(parsed.posts[0].excerpt).toBe('Ett utdrag');
    expect(parsed.posts[0].coverUrl).toBe('https://old.example.com/wp-content/uploads/2019/05/bild.jpg');
  });

  it('empty title gives slug as title and a warning; empty slug ⇒ from the title', () => {
    const parsed = parseWxrText(wxr(item({ title: '', name: 'utan-titel' }) + item({ id: '2', title: 'Hej Världen', name: '' })));
    expect(parsed.posts[0].title).toBe('utan-titel');
    expect(parsed.posts[1].slug).toBe('hej-varlden');
    expect(parsed.warnings.some((w) => w.code === 'empty_title')).toBe(true);
  });

  it('accepts older namespace (1.1) and other prefixes', () => {
    const xml = wxr(item({})).replace(/export\/1\.2\//g, 'export/1.1/').replace(/wp:/g, 'wordpress:').replace(/xmlns:wp=/, 'xmlns:wordpress=');
    expect(parseWxrText(xml).posts).toHaveLength(1);
  });

  it('normalizeSlug and parseWpDate', () => {
    expect(normalizeSlug('Åsa & Örjan')).toBe('asa-orjan');
    expect(normalizeSlug('caf%C3%A9')).toBe('cafe');
    expect(parseWpDate('0000-00-00 00:00:00')).toBeNull();
    expect(parseWpDate('nonsens')).toBeNull();
  });
});

describe('WordPress content', () => {
  it('removes Gutenberg comments and more', () => {
    expect(stripBlockComments('<!-- wp:paragraph --><p>a</p><!-- /wp:paragraph --><!--more-->')).toBe('<p>a</p>');
  });

  it('autop makes paragraphs from blank lines but does not touch finished HTML', () => {
    expect(autop('Rad ett\nrad två\n\nNytt stycke\n\n<ul><li>x</li></ul>')).toBe(
      '<p>Rad ett<br>\nrad två</p>\n<p>Nytt stycke</p>\n<ul><li>x</li></ul>',
    );
    expect(autop('<p>a</p>\n\nb')).toBe('<p>a</p>\n\nb');
  });

  it('translates caption, embed and video; removes gallery; does not touch [1]', () => {
    const { html, removed } = convertShortcodes(
      '[caption id="a" align="alignnone"]<img src="https://x/a.jpg"> En bild[/caption] [gallery ids="1,2"] ' +
        '[embed]https://www.youtube.com/watch?v=abc[/embed] [video src="javascript:alert(1)"] Not [1]',
    );
    expect(html).toContain('<figure><img src="https://x/a.jpg"><figcaption>En bild</figcaption></figure>');
    expect(html).toContain('<p><a href="https://www.youtube.com/watch?v=abc">https://www.youtube.com/watch?v=abc</a></p>');
    expect(html).not.toContain('gallery');
    expect(html).not.toContain('javascript');
    expect(html).toContain('Not [1]');
    expect(removed).toEqual(['gallery']);
  });

  it('lines with only a URL become links (no auto-embed)', () => {
    const { html } = wpContentToHtml('Titta:\n\nhttps://www.youtube.com/watch?v=abc\n\nSlut');
    expect(html).toContain('<p><a href="https://www.youtube.com/watch?v=abc">');
    expect(html).not.toContain('iframe');
  });
});

describe('images', () => {
  it('uploadsKey and size variants', () => {
    expect(uploadsKey('https://old.example.com/wp-content/uploads/2019/05/Bild-1024x768.JPG')).toBe('2019/05/bild-1024x768.jpg');
    expect(uploadsKey('https://x.files.wordpress.com/files/2019/05/a.png')).toBe('2019/05/a.png');
    expect(uploadsKey('https://old.example.com/annat/a.png')).toBeNull();
    expect(stripSizeSuffix('2019/05/bild-1024x768.jpg')).toBe('2019/05/bild.jpg');
  });

  it('finds files in the uploads zip and ignores unsafe paths and svg', () => {
    const zip = zipSync({
      'uploads/2019/05/bild.jpg': strToU8('jpg'),
      'uploads/2019/05/logo.svg': strToU8('<svg/>'),
      'wp-content/uploads/2020/01/foto-300x200.png': strToU8('png'),
    });
    const index = indexUploadsZip(zip);
    expect(findInUploads(index, 'https://old/wp-content/uploads/2019/05/bild-1024x768.jpg')).toBe('uploads/2019/05/bild.jpg');
    expect(findInUploads(index, 'https://old/wp-content/uploads/2020/01/foto-300x200.png')).toBe(
      'wp-content/uploads/2020/01/foto-300x200.png',
    );
    expect(findInUploads(index, 'https://old/wp-content/uploads/2019/05/logo.svg')).toBeNull();
    expect(() => indexUploadsZip(strToU8('ingen zip'))).toThrow();
  });

  it('rewriteImages turns video and audio from the old site into links', () => {
    const { html } = rewriteImages(
      '<video src="https://old/film.mp4"></video><audio><source src="javascript:alert(1)"></audio>',
      () => null,
    );
    expect(html).toBe('<p><a href="https://old/film.mp4">https://old/film.mp4</a></p><p></p>');
  });

  it('rewriteImages removes missing images, srcset and unpacks image links', () => {
    const { html, removed } = rewriteImages(
      '<p><a href="https://old/wp-content/uploads/2019/05/a.jpg"><img src="https://old/wp-content/uploads/2019/05/a-300x200.jpg" srcset="https://old/x 2x"></a> text</p>' +
        '<figure><img src="https://old/b.jpg"></figure><p><img src="https://new/c.jpg" srcset="https://old/c 2x"></p>',
      (u) => (u === 'https://new/c.jpg' ? u : null),
    );
    expect(html).toBe('<p> text</p><p><img src="https://new/c.jpg"></p>');
    expect(removed.sort()).toEqual(['https://old/b.jpg', 'https://old/wp-content/uploads/2019/05/a-300x200.jpg']);
  });
});

describe('import plan', () => {
  const parsed = parseWxrText(
    wxr(
      item({ id: '1', title: 'Redan här', name: 'redan-har' }) +
        item({ id: '2', title: 'Ny titel', name: 'krock', content: '<p><img src="https://old/wp-content/uploads/2019/05/a.jpg"></p>' }) +
        item({ id: '3', title: 'Annan', name: 'krock', content: `<p><img src="${MEDIA}x.png"><img src="https://old/c.jpg"></p>` }),
    ),
  );

  it('skips already imported, gives colliding slugs a suffix and finds image sources', () => {
    const uploads = indexUploadsZip(zipSync({ '2019/05/a.jpg': strToU8('x') }));
    const plan = planBlogImport(
      parsed,
      [
        { slug: 'redan-har', title: 'Redan här' },
        { slug: 'krock', title: 'Något annat' },
      ],
      uploads,
      isMedia,
    );
    expect(plan.alreadyImported.map((p) => p.slug)).toEqual(['redan-har']);
    expect(plan.posts.map((p) => p.slug)).toEqual(['krock-2', 'krock-3']);
    expect(plan.slugChanges).toHaveLength(2);
    expect(plan.images.get('https://old/wp-content/uploads/2019/05/a.jpg')).toEqual({ kind: 'uploads', path: '2019/05/a.jpg' });
    expect(plan.images.get(`${MEDIA}x.png`)).toEqual({ kind: 'media' });
    expect(plan.images.get('https://old/c.jpg')).toEqual({ kind: 'missing' });
  });

  it('statusFields: drafts by default, status kept on request', () => {
    const [published] = parseWxrText(wxr(item({}))).posts;
    const future = { ...published, status: 'future' as const, date: '2030-01-01T00:00:00.000Z' };
    const draft = { ...published, status: 'draft' as const };
    expect(statusFields(published, { lang: 'sv', keepStatus: false }, NOW)).toEqual({
      is_published: false,
      published_at: '2019-05-01T10:00:00.000Z',
      scheduled_publish_at: null,
    });
    expect(statusFields(published, { lang: 'sv', keepStatus: true }, NOW).is_published).toBe(true);
    expect(statusFields(future, { lang: 'sv', keepStatus: true }, NOW)).toEqual({
      is_published: false,
      published_at: null,
      scheduled_publish_at: '2030-01-01T00:00:00.000Z',
    });
    expect(statusFields(future, { lang: 'sv', keepStatus: false }, NOW).scheduled_publish_at).toBeNull();
    expect(statusFields(draft, { lang: 'sv', keepStatus: true }, NOW).published_at).toBeNull();
  });
});

describe('Markdown export', () => {
  it('writes front matter and Markdown', () => {
    const md = postToMarkdown(post({ title: 'Citat "så här"' }), { mediaPrefix: MEDIA, now: NOW });
    expect(md).toMatch(/^---\ntitle: "Citat \\"så här\\""\ndate: "2025-03-01T08:30:00.000Z"\nslug: "forsta-inlagget"\nlang: "sv"\ndraft: false\n/);
    expect(md).toContain('tags:\n  - "Hållbarhet"\n---');
    expect(md).toContain('## Rubrik');
    expect(md).toContain('[länk](https://example.com)');
    expect(md).toContain('**fetstil**');
  });

  it('removes scripts and turns allowed embeds into links', () => {
    const md = postToMarkdown(
      post({
        body: '<p>a</p><script>alert(1)</script><iframe src="https://www.youtube.com/embed/abc"></iframe><iframe src="https://evil.example/"></iframe>',
      }),
      { mediaPrefix: MEDIA, now: NOW },
    );
    expect(md).not.toContain('alert');
    expect(md).not.toContain('evil');
    expect(md).toContain('<https://www.youtube-nocookie.com/embed/abc>');
  });

  it('unique file names', () => {
    const used = new Set<string>();
    expect(markdownFileName('a', used)).toBe('posts/a.md');
    expect(markdownFileName('a', used)).toBe('posts/a-2.md');
    expect(markdownFileName('../x', used)).toBe('posts/x.md');
  });

  it('packs a zip with images from media and README; anything else stays as a link', async () => {
    const mapLimit = async <T, R>(items: T[], _n: number, fn: (i: T) => Promise<R>) => Promise.all(items.map(fn));
    const fetchFn = (async (url: string) =>
      url.endsWith('saknas.png') ? new Response('', { status: 404 }) : new Response(new Uint8Array([1, 2, 3]))) as unknown as typeof fetch;
    const { zip, assetCount, keptAsLinks } = await buildMarkdownZip(
      [post({ body: `<p><img src="${MEDIA}blog/bild.png"><img src="${MEDIA}blog/saknas.png"></p>` })],
      {
        mediaPrefix: MEDIA,
        isMedia,
        readme: { title: 'Blogg', intro: 'Intro', notIncludedHeading: 'Följer inte med', notIncluded: ['Discord'], keptAsLinksHeading: 'Länkar' },
        fetchFn,
        mapLimit,
        now: NOW,
      },
    );
    const files = unzipSync(zip);
    const names = Object.keys(files).sort();
    expect(names.filter((n) => n.startsWith('assets/'))).toHaveLength(2); // bild.png and omslag.jpg (same bytes, different extension)
    expect(assetCount).toBe(2);
    expect(keptAsLinks).toEqual([`${MEDIA}blog/saknas.png`]);
    const md = strFromU8(files['posts/forsta-inlagget.md']);
    expect(md).toMatch(/!\[\]\(\.\.\/assets\/[0-9a-f]{64}\.png\)/);
    expect(md).toMatch(/cover: "\.\.\/assets\/[0-9a-f]{64}\.jpg"/);
    expect(md).toContain(`${MEDIA}blog/saknas.png`);
    expect(strFromU8(files['README.md'])).toContain('- Discord');
  });
});

describe('authors and the source\'s id', () => {
  it('reads the display name for dc:creator, otherwise the login name', () => {
    const parsed = parseWxrText(
      wxr(
        item({ id: '1', name: 'a', extra: '<dc:creator><![CDATA[anna]]></dc:creator>' }) +
          item({ id: '2', name: 'b', extra: '<dc:creator><![CDATA[bertil]]></dc:creator>' }) +
          item({ id: '3', name: 'c' }),
        '<wp:author><wp:author_id>2</wp:author_id><wp:author_login><![CDATA[bertil]]></wp:author_login><wp:author_display_name><![CDATA[Bertil  B]]></wp:author_display_name></wp:author>',
      ),
    );
    expect(parsed.posts.map((p) => p.author)).toEqual(['anna', 'Bertil B', null]);
    expect(parsed.posts[0].sourceId).toBe('https://old.example.com/?p=1');
  });

  it('importByline: the site owner\'s name and empty ⇒ null, long name is shortened', () => {
    expect(importByline('Erik', 'erik')).toBeNull();
    expect(importByline('  ', 'Erik')).toBeNull();
    expect(importByline(null, 'Erik')).toBeNull();
    expect(importByline('Anna  Svensson', 'Erik')).toBe('Anna Svensson');
    expect(importByline('x'.repeat(200), undefined)).toHaveLength(120);
  });

  it('export: one wp:author per name, round trip gives the same byline', () => {
    const posts = [post(), post({ slug: 'b', byline: 'Anna' }), post({ slug: 'c', byline: 'anna' }), post({ slug: 'd', byline: 'Erik' })];
    expect(wxrAuthors(posts, 'Erik')).toEqual([
      { login: 'admin', name: 'Erik' },
      { login: 'author-2', name: 'Anna' },
    ]);
    const parsed = parseWxrText(buildWxr(posts, WXR_OPTS));
    expect(parsed.posts.map((p) => importByline(p.author, 'Erik'))).toEqual([null, 'Anna', 'Anna', null]);
  });

  it('Markdown: author in front matter only when a byline exists', () => {
    expect(postToMarkdown(post({ byline: 'Anna "A"' }), { mediaPrefix: MEDIA, now: NOW })).toContain('author: "Anna \\"A\\""');
    expect(postToMarkdown(post(), { mediaPrefix: MEDIA, now: NOW })).not.toContain('author:');
  });

  it('import plan: recognizes the source\'s id even when title and slug have changed, and duplicates in the file', () => {
    const parsed = parseWxrText(wxr(item({ id: '7', name: 'ny' }) + item({ id: '7', name: 'ny-igen' }) + item({ id: '8', name: 'annan' })));
    const plan = planBlogImport(parsed, [{ slug: 'omdopt', title: 'Omdöpt', import_source_id: 'https://old.example.com/?p=7' }], null, isMedia);
    expect(plan.alreadyImported.map((p) => p.slug)).toEqual(['ny', 'ny-igen']);
    expect(plan.posts.map((p) => p.slug)).toEqual(['annan']);
  });
});

