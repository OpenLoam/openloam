/**
 * A one-page PDF with a picture that fills an A4 page in landscape. The certificate is drawn on a
 * canvas, so every theme font and every script in a name works without embedding fonts. The same words are
 * also written as invisible text, so that the PDF can be searched, copied from and read aloud, and the
 * address of the public check is a link.
 */
export interface PdfText { text: string; /** 0–1 from the top of the page. */ y: number }
export interface ImagePdfInput {
  jpeg: Uint8Array;
  width: number;
  height: number;
  title: string;
  /** BCP 47 language of the text. */
  lang: string;
  text: PdfText[];
  link: { url: string; /** 0–1 of the page: left, top, right, bottom. */ box: [number, number, number, number] };
}

const PAGE_W = 841.89;
const PAGE_H = 595.28;

/** PDF string in UTF-16, for the title: any script. */
const utf16 = (s: string) =>
  `<FEFF${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
/** The characters Windows-1252 has beside Latin-1, such as the French œ and ’, in order from 0x80; a space where it has none. */
const CP1252 = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ';
/** Windows-1252 as hex for the text layer; other characters become "?" (the picture shows them correctly). */
const winAnsi = (s: string) =>
  `<${Array.from(s, (c) => {
    const n = c.codePointAt(0)!;
    if ((n >= 32 && n < 127) || (n >= 160 && n < 256)) return n;
    const at = CP1252.indexOf(c);
    return at >= 0 ? 0x80 + at : 63;
  })
    .map((n) => n.toString(16).padStart(2, '0')).join('')}>`;
/** URL in a PDF string: only printable ASCII, with the characters that have a meaning escaped. */
const uri = (s: string) => `(${encodeURI(s).replace(/[\\()]/g, (c) => `\\${c}`)})`;
const num = (n: number) => String(Math.round(n * 100) / 100);

export function buildImagePdf(input: ImagePdfInput): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    size += bytes.length;
  };
  const object = (body: string, stream?: Uint8Array) => {
    offsets.push(size);
    write(`${offsets.length} 0 obj\n${body}\n`);
    if (stream) { write('stream\n'); write(stream); write('\nendstream\n'); }
    write('endobj\n');
  };

  const lines = input.text.map((t) => `1 0 0 1 60 ${num(PAGE_H * (1 - t.y))} Tm ${winAnsi(t.text)} Tj`).join('\n');
  const content = enc.encode(`q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /I Do Q\nBT /F 14 Tf 3 Tr\n${lines}\nET`);
  const [left, top, right, bottom] = input.link.box;
  const rect = [left * PAGE_W, (1 - bottom) * PAGE_H, right * PAGE_W, (1 - top) * PAGE_H].map(num).join(' ');

  write('%PDF-1.7\n');
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marks the file as binary
  object(`<< /Type /Catalog /Pages 2 0 R /Lang (${input.lang.replace(/[^A-Za-z0-9-]/g, '')}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /I 4 0 R >> /Font << /F 6 0 R >> >> /Contents 5 0 R /Annots [7 0 R] >>`);
  object(`<< /Type /XObject /Subtype /Image /Width ${input.width} /Height ${input.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${input.jpeg.length} >>`, input.jpeg);
  object(`<< /Length ${content.length} >>`, content);
  object('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  object(`<< /Type /Annot /Subtype /Link /Rect [${rect}] /Border [0 0 0] /A << /S /URI /URI ${uri(input.link.url)} >> >>`);
  object(`<< /Title ${utf16(input.title)} >>`);

  const xref = size;
  write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const o of offsets) write(`${String(o).padStart(10, '0')} 00000 n \n`);
  write(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info 8 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
