/**
 * HTML from the editors, as an AI may read it: text and structure, not a page. Keeps a short list of
 * tags and attributes and drops the rest: scripts, styles, comments and `data-html` (the editor's encoded copy),
 * and embeds, whose address can be a video that participants have paid for.
 *
 * This is NOT a sanitiser for display (that is cleanLessonHtml/renderLessonHtml in src/): the result is only sent
 * as text. One pass, so that a long or broken text costs no more than its length.
 */
export const KEPT_TAGS = new Map<string, readonly string[]>(
  'p h1 h2 h3 h4 h5 h6 ul ol li strong b em i u s sub sup br hr blockquote pre code table thead tbody tr figure figcaption'
    .split(' ').map((t) => [t, []] as [string, string[]]),
);
KEPT_TAGS.set('a', ['href']).set('img', ['src', 'alt']).set('td', ['colspan', 'rowspan']).set('th', ['colspan', 'rowspan']);
/** Dropped with everything inside. */
export const DROPPED_TAGS = ['script', 'style', 'iframe', 'object', 'video', 'audio', 'svg', 'math', 'template', 'noscript', 'textarea', 'select'];
const EMBEDS = ['iframe', 'object', 'video', 'audio'];

/**
 * Reads a tag from the character after its name: where it ends, and its attributes. One by one, so that text inside
 * a quoted value is never taken for an attribute or for the end of the tag. The first of two with one name counts.
 */
export function readTag(html: string, from: number): { end: number; attrs: Map<string, string> } {
  const attrs = new Map<string, string>();
  const space = (c: string) => /\s/.test(c);
  let i = from;
  while (i < html.length && html[i] !== '>') {
    if (space(html[i]) || html[i] === '/') { i++; continue; }
    const start = i++;
    while (i < html.length && !space(html[i]) && !'/=>'.includes(html[i])) i++;
    const name = html.slice(start, i).toLowerCase();
    while (i < html.length && space(html[i])) i++;
    let value = '';
    if (html[i] === '=') {
      i++;
      while (i < html.length && space(html[i])) i++;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        const stop = close === -1 ? html.length : close;
        value = html.slice(i + 1, stop);
        i = stop + 1;
      } else {
        const valueStart = i;
        while (i < html.length && !space(html[i]) && html[i] !== '>') i++;
        value = html.slice(valueStart, i);
      }
    }
    if (!attrs.has(name)) attrs.set(name, value);
  }
  return { end: Math.min(i + 1, html.length), attrs };
}

function attributes(attrs: Map<string, string>, allowed: readonly string[]): string {
  let out = '';
  for (const name of allowed) {
    const value = attrs.get(name);
    if (value === undefined) continue;
    // Only ordinary addresses: no javascript:, no data: (a whole image as text), no mailto:.
    if ((name === 'href' || name === 'src') && !/^(https?:|\/|#)/i.test(value.trim())) continue;
    out += ` ${name}="${value.replace(/"/g, '&quot;')}"`;
  }
  return out;
}

export function readableHtml(html: unknown): string {
  if (typeof html !== 'string') return '';
  let out = '';
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) { out += html.slice(pos); break; }
    out += html.slice(pos, lt);
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      pos = end === -1 ? html.length : end + 3;
      continue;
    }
    const m = /^<(\/?)([a-z][a-z0-9-]{0,30})/i.exec(html.slice(lt, lt + 40));
    if (!m) {
      // `<!doctype`, `<?xml` or a loose "<" in the text.
      if (/^<[!?]/.test(html.slice(lt, lt + 2))) pos = readTag(html, lt + 2).end;
      else { out += '&lt;'; pos = lt + 1; }
      continue;
    }
    const name = m[2].toLowerCase();
    const { end, attrs } = readTag(html, lt + m[0].length);
    if (!m[1] && DROPPED_TAGS.includes(name)) {
      // Searched in the text itself: a lower-case copy can have other positions (İ becomes two characters).
      const closing = new RegExp(`</${name}(?=[\\s/>]|$)`, 'gi');
      closing.lastIndex = end;
      const close = closing.exec(html);
      if (EMBEDS.includes(name)) out += '[embedded media]';
      pos = close ? readTag(html, closing.lastIndex).end : html.length;
      continue;
    }
    if (KEPT_TAGS.has(name)) out += m[1] ? `</${name}>` : `<${name}${attributes(attrs, KEPT_TAGS.get(name)!)}>`;
    pos = end;
  }
  return out.trim();
}
