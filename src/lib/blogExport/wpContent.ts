import { safeHttpUrl } from '@/lib/courseExport/cc/xml';

/**
 * Turns WordPress content (`content:encoded`) into plain HTML before sanitising:
 * Gutenberg comments removed, "autop" text into paragraphs and the most common
 * shortcodes translated. The result is still untrusted and must go through
 * `cleanLessonHtml`.
 */

const BLOCK_TAGS =
  'address|article|aside|blockquote|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul';
const STARTS_WITH_BLOCK = new RegExp(`^<\\/?(?:${BLOCK_TAGS})[\\s/>]`, 'i');

/** Gutenberg's block markers (`<!-- wp:paragraph -->`) and `<!--more-->`. */
export function stripBlockComments(html: string): string {
  return html.replace(/<!--\s*\/?wp:[\s\S]*?-->/g, '').replace(/<!--\s*(more|nextpage|noteaser)\b[\s\S]*?-->/gi, '');
}

/**
 * Simplified `wpautop`: classic WordPress posts are stored with blank lines instead
 * of `<p>`. Used only when the text does not already have paragraphs.
 */
export function autop(html: string): string {
  if (/<p[\s>]/i.test(html)) return html;
  const text = html.replace(/\r\n?/g, '\n').trim();
  if (!text) return '';
  return text
    .split(/\n\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => (STARTS_WITH_BLOCK.test(chunk) ? chunk : `<p>${chunk.replace(/\n/g, '<br>\n')}</p>`))
    .join('\n');
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s\\]]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}

function linkParagraph(raw: string | null): string {
  const url = safeHttpUrl(raw?.trim());
  return url ? `<p><a href="${escapeAttr(url)}">${escapeAttr(url)}</a></p>` : '';
}

/** Shortcodes that are removed entirely (the content cannot be recreated without WordPress). */
const REMOVED_SHORTCODES = ['gallery', 'playlist'];

export type ShortcodeResult = { html: string; removed: string[] };

/**
 * Translates shortcodes:
 * - `[caption]<img …> Text[/caption]` ⇒ `<figure>` with `<figcaption>`,
 * - `[embed]url[/embed]`, `[video src=…]`, `[audio src=…]` ⇒ a paragraph with a link
 *   (embeds are never saved as iframes; `cleanLessonHtml` removes them anyway),
 * - `[gallery]`, `[playlist]` ⇒ removed (reported).
 * Other square brackets are left untouched, so ordinary text such as "[1]" is not affected.
 */
export function convertShortcodes(html: string): ShortcodeResult {
  const removed: string[] = [];
  let out = html.replace(
    /\[(caption|wp_caption)([^\]]*)\]([\s\S]*?)\[\/\1\]/gi,
    (_all, _name: string, attrs: string, inner: string) => {
      const imgMatch = /^\s*((?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?)([\s\S]*)$/i.exec(inner);
      const caption = attr(attrs, 'caption');
      const media = imgMatch ? imgMatch[1] : inner;
      const text = (imgMatch ? imgMatch[2] : '').trim() || caption || '';
      return `<figure>${media}${text ? `<figcaption>${text}</figcaption>` : ''}</figure>`;
    },
  );
  out = out.replace(/\[embed\b[^\]]*\]([\s\S]*?)\[\/embed\]/gi, (_all, url: string) => linkParagraph(url));
  out = out.replace(/\[(video|audio)\b([^\]]*)\](?:[\s\S]*?\[\/\1\])?/gi, (_all, name: string, attrs: string) => {
    const src = attr(attrs, 'src') ?? attr(attrs, 'mp4') ?? attr(attrs, 'mp3');
    if (!src) removed.push(name.toLowerCase());
    return linkParagraph(src);
  });
  for (const name of REMOVED_SHORTCODES) {
    const re = new RegExp(`\\[${name}\\b[^\\]]*\\](?:[\\s\\S]*?\\[\\/${name}\\])?`, 'gi');
    out = out.replace(re, () => {
      removed.push(name);
      return '';
    });
  }
  return { html: out, removed };
}

/**
 * A line with only a URL (WordPress auto-embed of YouTube etc.) becomes a link,
 * not an embed.
 */
export function bareUrlLines(html: string): string {
  return html.replace(/(^|\n)[ \t]*(https?:\/\/[^\s<>"]+)[ \t]*(?=\n|$)/g, (_all, lead: string, url: string) => {
    const p = linkParagraph(url);
    return p ? `${lead}${p}` : `${lead}${url}`;
  });
}

export function wpContentToHtml(raw: string): ShortcodeResult {
  const withoutComments = stripBlockComments(raw);
  const { html, removed } = convertShortcodes(withoutComments);
  return { html: autop(bareUrlLines(html)), removed };
}

/** Plain text from HTML (excerpt). DOMParser with text/html is inert: nothing is loaded or run. */
export function htmlToText(html: string): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}
