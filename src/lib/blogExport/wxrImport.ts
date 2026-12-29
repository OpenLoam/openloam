import { parseXml, XmlRejected } from '@/lib/courseExport/cc/import';
import { safeHttpUrl } from '@/lib/courseExport/cc/xml';
import { cleanLessonHtml } from '@/lib/courseExport/sanitize';
import { htmlToText, wpContentToHtml } from './wpContent';
import { HIDE_COMMENTS_META, parseComments, type WxrComment } from './wxrComments';
import { children, parseWpDate, text } from './wxrXml';

export { parseWpDate };

/**
 * Reads a WXR file (WordPress export) into blog posts. Runs in
 * the browser and writes nothing. The file is untrusted: XML with DOCTYPE/ENTITY
 * is rejected, size and count are limited and all HTML is sanitised with `cleanLessonHtml`.
 *
 * Only `post_type = post` is imported; pages are counted (shown in the preview),
 * attachments are used only to find cover images and the rest is skipped silently.
 */

export const WXR_LIMITS = {
  maxFileBytes: 50 * 1024 * 1024,
  maxPosts: 5000,
  maxTitleLength: 300,
  maxSlugLength: 200,
  maxBodyChars: 2_000_000,
  maxExcerptChars: 2000,
  maxTagsPerPost: 50,
};

export type WxrErrorCode = 'too_large' | 'doctype' | 'bad_xml' | 'not_wxr' | 'too_many_posts';

export class WxrError extends Error {
  constructor(public code: WxrErrorCode, public detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

export type WxrWarningCode =
  | 'private_post' // private post ⇒ draft
  | 'shortcode_removed' // [gallery] etc. could not be translated
  | 'multiple_authors' // several authors ⇒ everything ends up on the site owner
  | 'body_truncated' // body too long ⇒ the post is skipped
  | 'comment_truncated' // comment longer than MAX_COMMENT_CHARS ⇒ shortened
  | 'empty_title'; // empty title ⇒ the slug is used as the title

export type WxrWarning = { code: WxrWarningCode; post?: string; detail?: string };

export type WxrTag = { name: string; slug: string };

export type WxrPost = {
  /** `guid` or link; identifies the source post (for future idempotence/redirects). */
  sourceId: string;
  /** The post's old address, if it has one. */
  link: string | null;
  /** WordPress `post_id` (gives the redirect `/?p=<id>`), if it is a number. */
  wpId: string | null;
  title: string;
  slug: string;
  excerpt: string | null;
  /** Sanitised HTML. Image URLs still point to the source. */
  body: string;
  status: 'publish' | 'draft' | 'future';
  /** Had a password in WordPress ⇒ `status` is always 'draft', since posts here can't have one. */
  passwordProtected: boolean;
  /** Publication or scheduling time (ISO), if the source has one. */
  date: string | null;
  tags: WxrTag[];
  coverUrl: string | null;
  /** The author's display name (`wp:author_display_name` for `dc:creator`, otherwise the login name). */
  author: string | null;
  /** Approved comments, anonymised. A reply points to the first comment of its thread. */
  comments: WxrComment[];
  /** Exported from here with the archive switched off on the post: stays off. */
  hideComments: boolean;
};

export type ParsedWxr = {
  siteTitle: string;
  baseUrl: string | null;
  posts: WxrPost[];
  pagesSkipped: number;
  otherSkipped: number;
  authorCount: number;
  /** Comments left out: not approved, spam, pingbacks and trackbacks, without text. */
  commentsSkipped: number;
  warnings: WxrWarning[];
};

/** The same rules as `toSlug` in Admin → Blogg, after URL decoding (WordPress stores `%c3%a5`). */
export function normalizeSlug(raw: string): string {
  let s = raw;
  try {
    s = decodeURIComponent(raw);
  } catch {
    /* keep */
  }
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/å/g, 'a')
    .replace(/[äæ]/g, 'a')
    .replace(/[öø]/g, 'o')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, WXR_LIMITS.maxSlugLength)
    .replace(/-+$/, '');
}

function postDate(item: Element): string | null {
  const gmt = parseWpDate(text(item, 'wp', 'post_date_gmt'));
  if (gmt) return gmt;
  // Drafts often lack a GMT date; local time is interpreted as UTC (off by a few hours at most).
  const local = parseWpDate(text(item, 'wp', 'post_date'));
  if (local) return local;
  const pub = text(item, 'none', 'pubDate');
  const d = pub ? new Date(pub) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

/** WordPress's default category, which says nothing about the post. */
const DEFAULT_CATEGORY_SLUGS = new Set(['uncategorized', 'okategoriserade', 'okategoriserat']);

function postTags(item: Element): WxrTag[] {
  const bySlug = new Map<string, WxrTag>();
  for (const c of children(item, 'none', 'category')) {
    const domain = c.getAttribute('domain');
    if (domain !== 'category' && domain !== 'post_tag') continue;
    const name = (c.textContent ?? '').trim().slice(0, 100);
    const slug = normalizeSlug(c.getAttribute('nicename') || name);
    if (!name || !slug || DEFAULT_CATEGORY_SLUGS.has(slug)) continue;
    if (!bySlug.has(slug)) bySlug.set(slug, { name, slug });
  }
  return [...bySlug.values()].slice(0, WXR_LIMITS.maxTagsPerPost);
}

function postMeta(item: Element, key: string): string | null {
  for (const m of children(item, 'wp', 'postmeta')) {
    if (text(m, 'wp', 'meta_key') === key) return text(m, 'wp', 'meta_value');
  }
  return null;
}

export const MAX_BYLINE_LENGTH = 120;

function authorName(login: string, names: Map<string, string>): string | null {
  const name = (names.get(login) ?? login).slice(0, MAX_BYLINE_LENGTH).trim();
  return name || null;
}

export function parseWxrText(xml: string): ParsedWxr {
  if (xml.length > WXR_LIMITS.maxFileBytes) throw new WxrError('too_large');
  let root: Element;
  try {
    root = parseXml(xml);
  } catch (e) {
    if (e instanceof XmlRejected) throw new WxrError(e.reason === 'doctype' ? 'doctype' : 'bad_xml');
    throw e;
  }
  const channel = root.localName === 'rss' ? children(root, 'none', 'channel')[0] : undefined;
  if (!channel || children(channel, 'wp', 'wxr_version').length === 0) throw new WxrError('not_wxr');

  const items = children(channel, 'none', 'item');
  const warnings: WxrWarning[] = [];
  const authorEls = children(channel, 'wp', 'author');
  const authorCount = authorEls.length;
  const authorNames = new Map<string, string>();
  const authorIds = new Map<string, string>();
  for (const a of authorEls) {
    const login = text(a, 'wp', 'author_login').trim();
    const name = text(a, 'wp', 'author_display_name').replace(/\s+/g, ' ').trim();
    if (login) {
      authorNames.set(login, name || login);
      authorIds.set(login, text(a, 'wp', 'author_id').trim());
    }
  }
  if (authorCount > 1) warnings.push({ code: 'multiple_authors', detail: String(authorCount) });

  // Attachments: post_id ⇒ URL, for `_thumbnail_id`.
  const attachments = new Map<string, string>();
  for (const item of items) {
    if (text(item, 'wp', 'post_type') !== 'attachment') continue;
    const url = safeHttpUrl(text(item, 'wp', 'attachment_url').trim());
    if (url) attachments.set(text(item, 'wp', 'post_id').trim(), url);
  }

  const posts: WxrPost[] = [];
  let pagesSkipped = 0;
  let otherSkipped = 0;
  let commentsSkipped = 0;
  for (const item of items) {
    const type = text(item, 'wp', 'post_type').trim();
    if (type === 'page') {
      pagesSkipped++;
      continue;
    }
    if (type !== 'post') {
      if (type !== 'attachment') otherSkipped++;
      continue;
    }
    const rawStatus = text(item, 'wp', 'status').trim();
    let status: WxrPost['status'];
    if (rawStatus === 'publish') status = 'publish';
    else if (rawStatus === 'future') status = 'future';
    else if (rawStatus === 'draft' || rawStatus === 'pending' || rawStatus === 'private') status = 'draft';
    else {
      // trash, auto-draft, inherit …
      otherSkipped++;
      continue;
    }
    // WordPress exports a protected post as `publish`. Not trimmed: a password can be only spaces.
    const passwordProtected = text(item, 'wp', 'post_password') !== '';
    if (passwordProtected) status = 'draft';
    if (posts.length >= WXR_LIMITS.maxPosts) throw new WxrError('too_many_posts', String(WXR_LIMITS.maxPosts));

    let title = (text(item, 'none', 'title') || '').replace(/\s+/g, ' ').trim().slice(0, WXR_LIMITS.maxTitleLength);
    const slug = normalizeSlug(text(item, 'wp', 'post_name').trim() || title) || 'post';
    if (!title) {
      title = slug;
      warnings.push({ code: 'empty_title', post: slug });
    }
    if (rawStatus === 'private') warnings.push({ code: 'private_post', post: title });

    const rawBody = text(item, 'content', 'encoded');
    if (rawBody.length > WXR_LIMITS.maxBodyChars) {
      warnings.push({ code: 'body_truncated', post: title });
      otherSkipped++;
      continue;
    }
    const converted = wpContentToHtml(rawBody);
    for (const name of new Set(converted.removed)) warnings.push({ code: 'shortcode_removed', post: title, detail: name });
    const body = cleanLessonHtml(converted.html) ?? '';

    const excerptText = htmlToText(text(item, 'excerpt', 'encoded')).slice(0, WXR_LIMITS.maxExcerptChars);
    const thumbId = postMeta(item, '_thumbnail_id')?.trim();
    const link = safeHttpUrl(text(item, 'none', 'link').trim());
    const guid = text(item, 'none', 'guid').trim();
    const login = text(item, 'dc', 'creator').trim();
    const comments = parseComments(item, authorIds.get(login) ?? null);
    commentsSkipped += comments.skipped;
    if (comments.truncated > 0) warnings.push({ code: 'comment_truncated', post: title });

    posts.push({
      sourceId: (guid || link || slug).slice(0, 500),
      link,
      wpId: /^\d{1,12}$/.test(text(item, 'wp', 'post_id').trim()) ? text(item, 'wp', 'post_id').trim() : null,
      title,
      slug,
      excerpt: excerptText || null,
      body,
      status,
      passwordProtected,
      date: postDate(item),
      tags: postTags(item),
      coverUrl: thumbId ? (attachments.get(thumbId) ?? null) : null,
      author: authorName(login, authorNames),
      comments: comments.comments,
      hideComments: postMeta(item, HIDE_COMMENTS_META)?.trim() === '1',
    });
  }

  return {
    siteTitle: text(channel, 'none', 'title').trim(),
    baseUrl: safeHttpUrl(text(channel, 'wp', 'base_site_url').trim()),
    posts,
    pagesSkipped,
    otherSkipped,
    authorCount,
    commentsSkipped,
    warnings,
  };
}

export async function parseWxrFile(file: Blob): Promise<ParsedWxr> {
  if (file.size > WXR_LIMITS.maxFileBytes) throw new WxrError('too_large');
  return parseWxrText(await readText(file));
}

function readText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => { // older environments (e.g. jsdom)
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}
