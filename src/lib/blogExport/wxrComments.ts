import { stripInvalidXmlChars } from '@/lib/courseExport/cc/xml';
import type { ArchivedCommentRole } from '@/lib/blogCommentArchive';
import { children, parseWpDate, text } from './wxrXml';

/**
 * Comments in a WXR file, for the read-only archive under the post.
 *
 * ANONYMOUS BY DESIGN: `wp:comment_author`, `…_author_email`, `…_author_url`, `…_author_IP`,
 * `wp:comment_agent` and `wp:commentmeta` are never read, so they cannot end up in a preview, a
 * warning, a log or the database. Do not add them. The text is made plain; it is untrusted.
 */

/** The same limit as the CHECK in the migration 20261225170000. */
export const MAX_COMMENT_CHARS = 10_000;
/** Longer sources are cut before the HTML is parsed. */
const MAX_RAW_CHARS = 100_000;

/** Post meta in our own export: the archive is switched off on the post. */
export const HIDE_COMMENTS_META = '_openloam_hide_comments';

export type WxrComment = {
  /** The comment's number in the source, unique within the post. */
  sourceId: string;
  /** `sourceId` of the first comment in the thread, null for that comment itself. */
  parentSourceId: string | null;
  /** ISO, or null if the source has no date. */
  date: string | null;
  role: ArchivedCommentRole;
  /** Plain text with line breaks. */
  text: string;
};

const DROPPED = 'script, style, template, noscript, iframe, object, embed, svg, math';
const BLOCKS = 'p, div, li, ul, ol, blockquote, pre, h1, h2, h3, h4, h5, h6, tr';

function withoutMarkup(html: string): string {
  if (!/[<&]/.test(html)) return html; // most comments; saves a parser run for each of thousands
  const doc = new DOMParser().parseFromString(html, 'text/html'); // inert: runs and loads nothing
  doc.querySelectorAll(DROPPED).forEach((el) => el.remove());
  doc.querySelectorAll('br').forEach((el) => el.replaceWith('\n'));
  doc.querySelectorAll(BLOCKS).forEach((el) => {
    el.before('\n');
    el.after('\n');
  });
  return doc.body.textContent ?? '';
}

/** Comment HTML ⇒ plain text: tags disappear, a link becomes its text, line breaks are kept. */
export function commentToText(raw: string): { text: string; truncated: boolean } {
  const full = stripInvalidXmlChars(withoutMarkup(raw.slice(0, MAX_RAW_CHARS)))
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (full.length <= MAX_COMMENT_CHARS) return { text: full, truncated: raw.length > MAX_RAW_CHARS };
  // stripInvalidXmlChars: the cut may have split a surrogate pair, which the database refuses.
  return { text: `${stripInvalidXmlChars(full.slice(0, MAX_COMMENT_CHARS - 1)).trimEnd()}…`, truncated: true };
}

type CommentNode = { parent: string | null; comment: WxrComment | null };

/**
 * The first kept comment above each comment (or the comment itself). Goes through comments that were
 * left out (spam between two approved ones), stops at a missing parent and cuts circular references.
 */
function threadRoots(nodes: Map<string, CommentNode>): Map<string, string | null> {
  const roots = new Map<string, string | null>();
  for (const start of nodes.keys()) {
    const path: string[] = [];
    const onPath = new Set<string>();
    let at: string | null = start;
    while (at !== null && nodes.has(at) && !roots.has(at) && !onPath.has(at)) {
      path.push(at);
      onPath.add(at);
      at = nodes.get(at)!.parent;
    }
    if (at !== null && onPath.has(at)) {
      // A circle: the first kept comment in it starts the thread. Turn the path so that it comes last.
      const circle = path.splice(path.indexOf(at));
      const first = Math.max(0, circle.findIndex((id) => nodes.get(id)!.comment));
      path.push(...circle.slice(first + 1), ...circle.slice(0, first + 1));
      at = null;
    }
    let root = at === null ? null : (roots.get(at) ?? null);
    for (const id of path.reverse()) {
      root ??= nodes.get(id)!.comment ? id : null;
      roots.set(id, root);
    }
  }
  return roots;
}

/**
 * The approved comments of a post, in the file's order. `authorId` = `wp:author_id` of the post's
 * author; only a comment written while logged in as that user gets the role `author`.
 */
export function parseComments(
  item: Element,
  authorId: string | null,
): { comments: WxrComment[]; skipped: number; truncated: number } {
  const nodes = new Map<string, CommentNode>();
  let skipped = 0;
  let truncated = 0;
  children(item, 'wp', 'comment').forEach((el, i) => {
    const field = (name: string) => text(el, 'wp', name).trim();
    const id = /^\d{1,20}$/.test(field('comment_id')) ? field('comment_id') : `no-id-${i + 1}`;
    if (nodes.has(id)) {
      skipped++;
      return;
    }
    const parentId = field('comment_parent');
    const node: CommentNode = { parent: /^\d{1,20}$/.test(parentId) && !/^0+$/.test(parentId) ? parentId : null, comment: null };
    nodes.set(id, node);
    // An ordinary comment has the type '' (older WordPress) or 'comment'; the rest is pingback, trackback, plugins …
    if (field('comment_approved') !== '1' || !['', 'comment'].includes(field('comment_type'))) {
      skipped++;
      return;
    }
    const body = commentToText(text(el, 'wp', 'comment_content'));
    if (!body.text) {
      skipped++;
      return;
    }
    if (body.truncated) truncated++;
    const userId = field('comment_user_id');
    node.comment = {
      sourceId: id,
      parentSourceId: null,
      date: parseWpDate(field('comment_date_gmt')) ?? parseWpDate(field('comment_date')),
      // User 0 (or none) is a visitor who was not logged in.
      role: /^[1-9]\d*$/.test(userId) && userId === authorId ? 'author' : 'reader',
      text: body.text,
    };
  });
  const roots = threadRoots(nodes);
  const comments: WxrComment[] = [];
  for (const [id, { comment }] of nodes) {
    if (!comment) continue;
    const root = roots.get(id) ?? id;
    comments.push({ ...comment, parentSourceId: root === id ? null : root });
  }
  return { comments, skipped, truncated };
}
