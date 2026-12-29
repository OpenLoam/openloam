/**
 * HTML that an AI has written, before it is stored as a draft. The result is built from scratch out of a short
 * list of tags and attributes, so nothing that is not on the list can come through: no scripts, styles, classes,
 * comments, embeds or `data-*` (the editor decodes and shows `data-html`). It is sanitised again where it is shown
 * (cleanLessonHtml/renderSafeHtml in src/), like imported courses.
 *
 * Pictures must be in the site's own media library: an address anywhere else would let that server see every visitor.
 */
import { DROPPED_TAGS, KEPT_TAGS, readTag } from './readableHtml.ts';

export interface CleanHtml { html: string; errors: string[]; removed: string[] }

const MAX_URL = 2000;
/** Ordinary links: https, http, mail, a path on the site (not `//` or `/\`, also not written as an entity) or an anchor. */
export const isSafeLink = (url: string) =>
  url.length <= MAX_URL && !/[\s\p{Cc}<>"\\]/u.test(url) && /^(https?:\/\/[^/&]|mailto:[^&]|\/$|\/[^/&]|#)/i.test(url);

/** `mediaPrefix`: https://<project>.supabase.co/storage/v1/object/public/media/ */
export function isMediaAddress(url: string, mediaPrefix: string): boolean {
  return url.length <= MAX_URL && url.startsWith(mediaPrefix) &&
    /^(?!.*\.\.)(?!.*%(?:2e|2f|5c))[^\s"'<>&?#\\]+$/i.test(url.slice(mediaPrefix.length));
}

const escapeText = (s: string) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeValue = (s: string) => escapeText(s).replace(/"/g, '&quot;');

export function cleanDraftHtml(html: string, mediaPrefix: string): CleanHtml {
  const errors = new Set<string>();
  const removed = new Set<string>();
  let out = '';
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    out += escapeText(html.slice(pos, lt === -1 ? html.length : lt));
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      removed.add('comments');
      pos = end === -1 ? html.length : end + 3;
      continue;
    }
    const m = /^<(\/?)([a-z][a-z0-9-]{0,30})/i.exec(html.slice(lt, lt + 40));
    if (!m) {
      if (/^<[!?]/.test(html.slice(lt, lt + 2))) pos = readTag(html, lt + 2).end;
      else { out += '&lt;'; pos = lt + 1; }
      continue;
    }
    const name = m[2].toLowerCase();
    const { end, attrs } = readTag(html, lt + m[0].length);
    pos = end;
    if (!m[1] && DROPPED_TAGS.includes(name)) {
      removed.add(`<${name}> with its content`);
      const closing = new RegExp(`</${name}(?=[\\s/>]|$)`, 'gi');
      closing.lastIndex = end;
      pos = closing.exec(html) ? readTag(html, closing.lastIndex).end : html.length;
      continue;
    }
    const allowed = KEPT_TAGS.get(name);
    if (!allowed) { removed.add(`<${name}>`); continue; }
    if (m[1]) { out += `</${name}>`; continue; }
    if (name === 'img') {
      const alt = attrs.get('alt') ?? '';
      if (!isMediaAddress(attrs.get('src') ?? '', mediaPrefix)) {
        errors.add("a picture must be one from the site's own media library; leave it out and let a person add it");
      } else if (!alt.trim()) errors.add('a picture needs an alt text');
    }
    let tag = `<${name}`;
    for (const [attr, value] of attrs) {
      if (!allowed.includes(attr)) { removed.add(`the attribute ${attr.slice(0, 30)}`); continue; }
      if (attr === 'href' && !isSafeLink(value)) { errors.add(`the link ${JSON.stringify(value.slice(0, 80))} is not allowed`); continue; }
      if ((attr === 'colspan' || attr === 'rowspan') && !/^\d{1,2}$/.test(value)) continue;
      tag += ` ${attr}="${escapeValue(value)}"`;
    }
    out += `${tag}>`;
  }
  return { html: out.trim(), errors: [...errors].slice(0, 10), removed: [...removed].slice(0, 10) };
}
