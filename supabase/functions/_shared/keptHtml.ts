/**
 * The parts of an existing text that an AI may not write: films and other embeds, the editor's blocks of HTML,
 * and pictures, whose size and place it is never shown. Reading gives a mark, `[[kept:1]]`, in place of each. When the
 * text comes back every mark must be there once, and the part is put back exactly as it was from the original.
 */
import { DROPPED_TAGS, readTag } from './readableHtml.ts';

export interface KeptPart { html: string; what: 'picture' | 'embed'; alt?: string }
const MARK = /\[\[kept:(\d{1,4})\]\]/g;

/** Where the element that starts before `from` ends: its own closing tag, or the end of the text. */
function closingTag(html: string, name: string, from: number): number {
  let depth = 1;
  let pos = from;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) break;
    const m = /^<(\/?)([a-z][a-z0-9-]*)/i.exec(html.slice(lt, lt + 40));
    if (!m) { pos = lt + 1; continue; }
    pos = readTag(html, lt + m[0].length).end;
    if (m[2].toLowerCase() !== name) continue;
    depth += m[1] ? -1 : 1;
    if (depth === 0) return pos;
  }
  return html.length;
}

export function takeOutKept(html: unknown): { html: string; parts: KeptPart[] } {
  if (typeof html !== 'string') return { html: '', parts: [] };
  const parts: KeptPart[] = [];
  let out = '';
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) break;
    out += html.slice(pos, lt);
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      pos = end === -1 ? html.length : end + 3;
      out += html.slice(lt, pos);
      continue;
    }
    const m = /^<([a-z][a-z0-9-]*)/i.exec(html.slice(lt, lt + 40));
    if (!m) { out += '<'; pos = lt + 1; continue; }
    const name = m[1].toLowerCase();
    const { end, attrs } = readTag(html, lt + m[0].length);
    const picture = name === 'img';
    if (!picture && !DROPPED_TAGS.includes(name) && !attrs.has('data-html') && attrs.get('data-type') !== 'raw-html') {
      out += html.slice(lt, end);
      pos = end;
      continue;
    }
    pos = picture ? end : closingTag(html, name, end);
    parts.push({ html: html.slice(lt, pos), what: picture ? 'picture' : 'embed', ...(picture ? { alt: attrs.get('alt') ?? '' } : {}) });
    out += `[[kept:${parts.length}]]`;
  }
  return { html: out + html.slice(pos), parts };
}

/** `html` has been through cleanDraftHtml, so every `<…>` in it is one whole tag. Null = a mark is missing, doubled, unknown or inside a tag. */
export function putBackKept(html: string, parts: KeptPart[]): string | null {
  const seen = [...html.matchAll(MARK)].map((m) => Number(m[1])).sort((a, b) => a - b);
  if (seen.length !== parts.length || seen.some((n, i) => n !== i + 1)) return null;
  let inText = 0;
  const out = html.split(/(<[^>]*>)/).map((piece, i) => (i % 2 ? piece : piece.replace(MARK, (_m, n) => { inText++; return parts[Number(n) - 1].html; }))).join('');
  return inText === parts.length ? out : null;
}
