import { escapeXml, safeHttpUrl, stripInvalidXmlChars, XML_DECLARATION } from '@/lib/courseExport/cc/xml';
import { postStatus, type BlogPostExport, type BlogTagRef } from './types';
import { HIDE_COMMENTS_META } from './wxrComments';
import { languageLocale, type AppLanguage } from '@/lib/languages';
import { route } from '@/lib/routes';

/**
 * WXR 1.2 export (WordPress eXtended RSS) of blog posts. The format
 * has no real specification; the structure follows WordPress's own export so that
 * `wordpress-importer` and other platforms (Ghost, Substack) can read the file.
 *
 * All text is escaped with `escapeXml`; HTML content is in CDATA where `]]>` is split up.
 */
export const WXR_VERSION = '1.2';

export const WXR_NS = {
  excerpt: 'http://wordpress.org/export/1.2/excerpt/',
  content: 'http://purl.org/rss/1.0/modules/content/',
  wfw: 'http://wellformedweb.org/CommentAPI/',
  dc: 'http://purl.org/dc/elements/1.1/',
  wp: 'http://wordpress.org/export/1.2/',
} as const;

export type WxrOptions = {
  siteTitle: string;
  siteUrl: string;
  /** Display name as `dc:creator` (the site owner; blog posts have no author of their own yet). */
  authorName: string;
  /** Shown as the author of archived comments by readers (the archive is anonymous). */
  readerName: string;
  language: AppLanguage;
  now?: Date;
};

/** CDATA block where `]]>` in the content is split into two blocks. */
export function cdata(value: string | null | undefined): string {
  const text = stripInvalidXmlChars(String(value ?? ''));
  return `<![CDATA[${text.split(']]>').join(']]]]><![CDATA[>')}]]>`;
}

/** `YYYY-MM-DD HH:MM:SS` in UTC, like WordPress `post_date_gmt`. Invalid ⇒ `0000-00-00 00:00:00`. */
export function wpDate(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '0000-00-00 00:00:00';
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function rfc822(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toUTCString().replace('GMT', '+0000') : '';
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** The post's public address on this site. */
export function postUrl(siteUrl: string, slug: string, lang: AppLanguage): string {
  return `${trimSlash(siteUrl)}${route('blog', lang, encodeURIComponent(slug))}`;
}

function uniqueTags(posts: BlogPostExport[]): BlogTagRef[] {
  const bySlug = new Map<string, BlogTagRef>();
  for (const p of posts) for (const t of p.tags) if (!bySlug.has(t.slug)) bySlug.set(t.slug, t);
  return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

const OWNER_LOGIN = 'admin';

/** Login name per author: the site owner `admin`, custom author names `author-2`, `author-3` … */
export function wxrAuthors(posts: BlogPostExport[], ownerName: string): { login: string; name: string }[] {
  const authors = [{ login: OWNER_LOGIN, name: ownerName }];
  const seen = new Set([ownerName.trim().toLowerCase()]);
  for (const p of posts) {
    const name = p.byline?.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    authors.push({ login: `author-${authors.length + 1}`, name });
  }
  return authors;
}

export function buildWxr(posts: BlogPostExport[], opts: WxrOptions): string {
  const now = opts.now ?? new Date();
  const siteUrl = safeHttpUrl(opts.siteUrl) ?? '';
  const base = trimSlash(siteUrl);
  const lines: string[] = [];
  const push = (s: string) => lines.push(s);

  push(XML_DECLARATION.trimEnd());
  push(
    `<rss version="2.0" xmlns:excerpt="${WXR_NS.excerpt}" xmlns:content="${WXR_NS.content}" ` +
      `xmlns:wfw="${WXR_NS.wfw}" xmlns:dc="${WXR_NS.dc}" xmlns:wp="${WXR_NS.wp}">`,
  );
  push('<channel>');
  push(`\t<title>${escapeXml(opts.siteTitle)}</title>`);
  push(`\t<link>${escapeXml(base)}</link>`);
  push('\t<description></description>');
  push(`\t<pubDate>${escapeXml(rfc822(now.toISOString()))}</pubDate>`);
  push(`\t<language>${opts.language === 'en' ? 'en-US' : languageLocale(opts.language)}</language>`);
  push(`\t<wp:wxr_version>${WXR_VERSION}</wp:wxr_version>`);
  push(`\t<wp:base_site_url>${escapeXml(base)}</wp:base_site_url>`);
  push(`\t<wp:base_blog_url>${escapeXml(base)}</wp:base_blog_url>`);
  const authors = wxrAuthors(posts, opts.authorName);
  const loginFor = (post: BlogPostExport) => {
    const name = post.byline?.trim().toLowerCase();
    return (name && authors.find((a) => a.name.trim().toLowerCase() === name)?.login) || OWNER_LOGIN;
  };
  authors.forEach((a, i) => {
    push('\t<wp:author>');
    push(`\t\t<wp:author_id>${i + 1}</wp:author_id>`);
    push(`\t\t<wp:author_login>${cdata(a.login)}</wp:author_login>`);
    push(`\t\t<wp:author_display_name>${cdata(a.name)}</wp:author_display_name>`);
    push('\t</wp:author>');
  });

  uniqueTags(posts).forEach((tag, i) => {
    push('\t<wp:tag>');
    push(`\t\t<wp:term_id>${i + 1}</wp:term_id>`);
    push(`\t\t<wp:tag_slug>${cdata(tag.slug)}</wp:tag_slug>`);
    push(`\t\t<wp:tag_name>${cdata(tag.name)}</wp:tag_name>`);
    if (tag.lang) {
      push('\t\t<wp:termmeta>');
      push(`\t\t\t<wp:meta_key>${cdata('_openloam_lang')}</wp:meta_key>`);
      push(`\t\t\t<wp:meta_value>${cdata(tag.lang)}</wp:meta_value>`);
      push('\t\t</wp:termmeta>');
    }
    push('\t</wp:tag>');
  });

  let nextCommentId = 1;
  // post_id: the posts first (1..n), the cover images as attachments after them.
  let nextId = posts.length + 1;
  posts.forEach((post, i) => {
    const id = i + 1;
    const status = postStatus(post, now);
    const date = status === 'future' ? post.scheduledPublishAt : (post.publishedAt ?? post.createdAt);
    const cover = safeHttpUrl(post.coverImageUrl);
    const coverId = cover ? nextId++ : null;
    const link = postUrl(base, post.slug, post.lang);

    push('\t<item>');
    push(`\t\t<title>${escapeXml(post.title)}</title>`);
    push(`\t\t<link>${escapeXml(link)}</link>`);
    push(`\t\t<pubDate>${escapeXml(rfc822(date))}</pubDate>`);
    push(`\t\t<dc:creator>${cdata(loginFor(post))}</dc:creator>`);
    // The guid keeps the first /blogg address: an import recognises a post by it, also from an older export.
    push(`\t\t<guid isPermaLink="false">${escapeXml(`${trimSlash(base)}/blogg/${encodeURIComponent(post.slug)}`)}</guid>`);
    push('\t\t<description></description>');
    push(`\t\t<content:encoded>${cdata(post.body)}</content:encoded>`);
    push(`\t\t<excerpt:encoded>${cdata(post.excerpt ?? '')}</excerpt:encoded>`);
    push(`\t\t<wp:post_id>${id}</wp:post_id>`);
    push(`\t\t<wp:post_date>${cdata(wpDate(date))}</wp:post_date>`);
    push(`\t\t<wp:post_date_gmt>${cdata(wpDate(date))}</wp:post_date_gmt>`);
    push(`\t\t<wp:post_modified>${cdata(wpDate(post.updatedAt ?? date))}</wp:post_modified>`);
    push(`\t\t<wp:post_modified_gmt>${cdata(wpDate(post.updatedAt ?? date))}</wp:post_modified_gmt>`);
    push('\t\t<wp:comment_status>closed</wp:comment_status>');
    push('\t\t<wp:ping_status>closed</wp:ping_status>');
    push(`\t\t<wp:post_name>${cdata(post.slug)}</wp:post_name>`);
    push(`\t\t<wp:status>${status}</wp:status>`);
    push('\t\t<wp:post_parent>0</wp:post_parent>');
    push('\t\t<wp:menu_order>0</wp:menu_order>');
    push('\t\t<wp:post_type>post</wp:post_type>');
    push('\t\t<wp:post_password></wp:post_password>');
    push('\t\t<wp:is_sticky>0</wp:is_sticky>');
    for (const tag of post.tags) {
      push(`\t\t<category domain="post_tag" nicename="${escapeXml(tag.slug)}">${cdata(tag.name)}</category>`);
    }
    push('\t\t<wp:postmeta>');
    push(`\t\t\t<wp:meta_key>${cdata('_openloam_lang')}</wp:meta_key>`);
    push(`\t\t\t<wp:meta_value>${cdata(post.lang)}</wp:meta_value>`);
    push('\t\t</wp:postmeta>');
    const video = safeHttpUrl(post.videoUrl);
    if (video) {
      push('\t\t<wp:postmeta>');
      push(`\t\t\t<wp:meta_key>${cdata('_openloam_video_url')}</wp:meta_key>`);
      push(`\t\t\t<wp:meta_value>${cdata(video)}</wp:meta_value>`);
      push('\t\t</wp:postmeta>');
    }
    if (coverId) {
      push('\t\t<wp:postmeta>');
      push(`\t\t\t<wp:meta_key>${cdata('_thumbnail_id')}</wp:meta_key>`);
      push(`\t\t\t<wp:meta_value>${cdata(String(coverId))}</wp:meta_value>`);
      push('\t\t</wp:postmeta>');
    }
    if (post.comments.length > 0 && post.hideComments) {
      push('\t\t<wp:postmeta>');
      push(`\t\t\t<wp:meta_key>${cdata(HIDE_COMMENTS_META)}</wp:meta_key>`);
      push(`\t\t\t<wp:meta_value>${cdata('1')}</wp:meta_value>`);
      push('\t\t</wp:postmeta>');
    }
    // The archived comments. No email, web address or IP: they are not stored here.
    const commentIds = new Map(post.comments.map((c) => [c.id, nextCommentId++]));
    const login = loginFor(post);
    const postAuthor = authors.findIndex((a) => a.login === login);
    for (const c of post.comments) {
      const byAuthor = c.role === 'author';
      push('\t\t<wp:comment>');
      push(`\t\t\t<wp:comment_id>${commentIds.get(c.id)}</wp:comment_id>`);
      push(`\t\t\t<wp:comment_author>${cdata(byAuthor ? authors[postAuthor].name : opts.readerName)}</wp:comment_author>`);
      push(`\t\t\t<wp:comment_date>${cdata(wpDate(c.postedAt))}</wp:comment_date>`);
      push(`\t\t\t<wp:comment_date_gmt>${cdata(wpDate(c.postedAt))}</wp:comment_date_gmt>`);
      // The archive is plain text, the field is HTML.
      push(`\t\t\t<wp:comment_content>${cdata(escapeXml(c.body))}</wp:comment_content>`);
      push('\t\t\t<wp:comment_approved>1</wp:comment_approved>');
      push('\t\t\t<wp:comment_type>comment</wp:comment_type>');
      push(`\t\t\t<wp:comment_parent>${(c.parentId && commentIds.get(c.parentId)) || 0}</wp:comment_parent>`);
      push(`\t\t\t<wp:comment_user_id>${byAuthor ? postAuthor + 1 : 0}</wp:comment_user_id>`);
      push('\t\t</wp:comment>');
    }
    push('\t</item>');

    if (cover && coverId) {
      push('\t<item>');
      push(`\t\t<title>${escapeXml(post.title)}</title>`);
      push(`\t\t<link>${escapeXml(cover)}</link>`);
      push(`\t\t<pubDate>${escapeXml(rfc822(date))}</pubDate>`);
      push(`\t\t<dc:creator>${cdata(loginFor(post))}</dc:creator>`);
      push(`\t\t<guid isPermaLink="false">${escapeXml(cover)}</guid>`);
      push('\t\t<description></description>');
      push(`\t\t<content:encoded>${cdata('')}</content:encoded>`);
      push(`\t\t<excerpt:encoded>${cdata('')}</excerpt:encoded>`);
      push(`\t\t<wp:post_id>${coverId}</wp:post_id>`);
      push(`\t\t<wp:post_date>${cdata(wpDate(date))}</wp:post_date>`);
      push(`\t\t<wp:post_date_gmt>${cdata(wpDate(date))}</wp:post_date_gmt>`);
      push('\t\t<wp:comment_status>closed</wp:comment_status>');
      push('\t\t<wp:ping_status>closed</wp:ping_status>');
      push(`\t\t<wp:post_name>${cdata(`${post.slug}-cover`)}</wp:post_name>`);
      push('\t\t<wp:status>inherit</wp:status>');
      push(`\t\t<wp:post_parent>${id}</wp:post_parent>`);
      push('\t\t<wp:menu_order>0</wp:menu_order>');
      push('\t\t<wp:post_type>attachment</wp:post_type>');
      push('\t\t<wp:post_password></wp:post_password>');
      push('\t\t<wp:is_sticky>0</wp:is_sticky>');
      push(`\t\t<wp:attachment_url>${cdata(cover)}</wp:attachment_url>`);
      push('\t</item>');
    }
  });

  push('</channel>');
  push('</rss>');
  return lines.join('\n') + '\n';
}
