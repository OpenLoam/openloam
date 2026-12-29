/**
 * Escapes text placed in XML or HTML content and attributes. Also removes
 * characters not allowed in XML 1.0 so that the manifest stays well-formed
 * even with odd titles.
 */
function isXmlChar(code: number): boolean {
  return code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000;
}

/** Removes characters that XML 1.0 does not allow (control characters, lone surrogates). */
export function stripInvalidXmlChars(value: string): string {
  let out = '';
  for (const ch of value) {
    // for..of goes per code point: a lone surrogate comes as a character of its own (0xd800–0xdfff, not valid).
    if (isXmlChar(ch.codePointAt(0) ?? 0)) out += ch;
  }
  return out;
}

export function escapeXml(value: string | null | undefined): string {
  return stripInvalidXmlChars(String(value ?? ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';

/** Only http(s) URLs are let into links and `href`; everything else becomes `null`. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}
