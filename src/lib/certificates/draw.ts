import type { DesignTokens } from '@/lib/designTokens';
import { FONT_DEFS, loadFont } from '@/lib/fonts';
import { contrastRatio, parseHex } from '@/lib/contrast';
import { languageLocale } from '@/lib/languages';
import { siteTextsIn, type SiteTexts } from '@/lib/siteName';
import { slugForFile } from '@/lib/csv';
import { certificateLanguage, type CertificateTexts } from './text';
import { buildImagePdf, type PdfText } from './pdf';
import { certificateUrl, formatIssuedOn, type Certificate } from './store';

/** What the certificate looks like: the site's theme, name and logo. Always on white, it may be printed. */
export interface CertificateLook {
  tokens: DesignTokens;
  texts: CertificateTexts;
  siteName: string;
  /** The name per language; left out ⇒ `siteName`. */
  siteTexts?: SiteTexts;
  siteUrl: string;
  logoUrl: string;
  ownerName: string;
}
export type CertificateData = Pick<Certificate, 'id' | 'participant_name' | 'course_title' | 'language' | 'issued_on'>;

// A4 landscape at 200 dots per inch
const W = 2339;
const H = 1654;
const TEXT_WIDTH = W - 2 * 260;
const INK = '#1f2937';
const MUTED = '#4b5563';

/** The theme's main colour for text on white, or dark grey if it would be hard to read. */
export function headingColor(primary: string): string {
  const rgb = parseHex(primary);
  return rgb && contrastRatio(rgb, { r: 255, g: 255, b: 255 }) >= 4.5 ? primary : INK;
}

/** Splits text into at most `max` lines that fit; the caller shrinks the font if null. */
export function wrapLines(text: string, width: number, max: number, measure: (s: string) => number): string[] | null {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width) { line = next; continue; }
    if (!line || measure(word) > width) return null;
    lines.push(line);
    line = word;
  }
  lines.push(line);
  return lines.length <= max ? lines : null;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!url) { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous'; // otherwise the canvas cannot be exported
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function createCertificatePdf(cert: CertificateData, look: CertificateLook): Promise<Blob> {
  const lang = certificateLanguage(look.texts, cert.language);
  const text = look.texts[lang];
  const { siteName } = siteTextsIn({ siteName: look.siteName, siteTagline: '', siteTexts: look.siteTexts }, lang);
  const signature = text.signature || look.ownerName || siteName;
  const date = formatIssuedOn(cert.issued_on, lang);
  const url = certificateUrl(look.siteUrl, cert.id, lang);
  const { typography, colors } = look.tokens;
  const headingFont = FONT_DEFS[typography.headingFont].stack;
  const bodyFont = FONT_DEFS[typography.bodyFont].stack;
  const bold = typography.headingWeight;

  // Fetch the fonts for exactly these characters (the files are split by alphabet).
  const all = [text.heading, text.intro, text.outro, cert.participant_name, cert.course_title, date, signature, siteName, url].join(' ');
  await Promise.all([loadFont(typography.headingFont), loadFont(typography.bodyFont)]);
  const [logo] = await Promise.all([
    loadImage(look.logoUrl),
    document.fonts.load(`${bold} 60px ${headingFont}`, all),
    document.fonts.load(`400 60px ${bodyFont}`, all),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const layer: PdfText[] = [];

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = colors.primary;
  ctx.lineWidth = 16;
  ctx.strokeRect(70, 70, W - 140, H - 140);
  ctx.lineWidth = 3;
  ctx.strokeRect(100, 100, W - 200, H - 200);
  ctx.textAlign = 'center';

  /** Centred text, shrunk until it fits. `y` is the baseline of the first line; returns the last one. */
  const write = (s: string, y: number, size: number, font: string, weight: number, color: string, lines = 1, x = W / 2, width = TEXT_WIDTH) => {
    let px = size;
    let out: string[] | null = null;
    for (; px >= 20 && !out; px -= 4) {
      ctx.font = `${weight} ${px}px ${font}`;
      out = wrapLines(s, width, lines, (v) => ctx.measureText(v).width);
      if (out) break;
    }
    ctx.fillStyle = color;
    (out ?? [s]).forEach((l, i) => {
      const at = y + i * px * 1.2;
      ctx.fillText(l, x, at, width);
      layer.push({ text: l, y: at / H });
    });
    return y + ((out?.length ?? 1) - 1) * px * 1.2;
  };

  if (logo) {
    const scale = Math.min(520 / logo.naturalWidth, 170 / logo.naturalHeight);
    const w = logo.naturalWidth * scale;
    const h = logo.naturalHeight * scale;
    ctx.drawImage(logo, (W - w) / 2, 180 + (170 - h) / 2, w, h);
  } else {
    write(siteName, 290, 56, headingFont, bold, MUTED);
  }
  write(text.heading, 510, 112, headingFont, bold, headingColor(colors.primary));
  write(text.intro, 640, 44, bodyFont, 400, MUTED);
  write(cert.participant_name, 775, 100, headingFont, bold, INK);
  write(text.outro, 885, 44, bodyFont, 400, MUTED);
  write(cert.course_title, 1010, 76, headingFont, bold, INK, 2);
  ctx.fillStyle = colors.primary;
  ctx.fillRect(W / 2 - 80, 1160, 160, 6);
  write(date, 1290, 44, bodyFont, 400, INK, 1, W * 0.28, 700);
  write(signature, 1290, 44, bodyFont, 400, INK, 1, W * 0.72, 700);
  write(url, 1480, 30, bodyFont, 400, MUTED);

  const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!jpeg) throw new Error('canvas');
  return new Blob([buildImagePdf({
    jpeg: new Uint8Array(await jpeg.arrayBuffer()),
    width: W,
    height: H,
    title: `${text.heading}: ${cert.participant_name}, ${cert.course_title}`,
    lang: languageLocale(lang),
    text: layer,
    link: { url, box: [0.11, 1440 / H, 0.89, 1500 / H] },
  })], { type: 'application/pdf' });
}

export async function downloadCertificate(cert: CertificateData, look: CertificateLook): Promise<void> {
  const href = URL.createObjectURL(await createCertificatePdf(cert, look));
  const a = document.createElement('a');
  a.href = href;
  a.download = `${slugForFile(`${look.texts[certificateLanguage(look.texts, cert.language)].heading} ${cert.course_title}`) || 'certificate'}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}
