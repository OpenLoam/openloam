/** Reading elements in a WXR file: shared by `wxrImport.ts` (posts) and `wxrComments.ts` (comments). */

export type NsKind = 'wp' | 'content' | 'excerpt' | 'dc' | 'none';

/** WordPress has changed version in the namespace (1.0–1.2); the prefix can be called anything. */
function nsKind(uri: string | null): NsKind {
  if (!uri) return 'none';
  if (/^https?:\/\/wordpress\.org\/export\/\d+\.\d+\/excerpt\/?$/.test(uri)) return 'excerpt';
  if (/^https?:\/\/wordpress\.org\/export\/\d+\.\d+\/?$/.test(uri)) return 'wp';
  if (uri === 'http://purl.org/rss/1.0/modules/content/') return 'content';
  if (uri === 'http://purl.org/dc/elements/1.1/') return 'dc';
  return 'none';
}

export function children(el: Element, kind: NsKind, name: string): Element[] {
  return Array.from(el.children).filter((c) => c.localName === name && nsKind(c.namespaceURI) === kind);
}

export function text(el: Element, kind: NsKind, name: string): string {
  return children(el, kind, name)[0]?.textContent ?? '';
}

/** `2019-05-01 10:00:00` (UTC) ⇒ ISO. Zero date and invalid values ⇒ null. */
export function parseWpDate(raw: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!m || m[1] === '0000') return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
