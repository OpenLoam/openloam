import enCertificate from '@/i18n/locales/en/certificate.json';
import { contentTexts } from '@/i18n/contentTexts';
import { FALLBACK_LANGUAGE, INSTALLED_CODES, type AppLanguage } from '@/lib/languages';

/**
 * The editable text on the course certificates, one version per language of the site, for all courses. Stored
 * as JSON in `admin_settings.certificate_text` (publicly readable, nothing sensitive). Name, course and date
 * are not text: they are stored on each certificate when it is issued.
 */
export const CERTIFICATE_TEXT_KEY = 'certificate_text';

export interface CertificateText {
  heading: string;
  /** Before the participant's name. */
  intro: string;
  /** Between the name and the course. */
  outro: string;
  /** Who issues it; empty ⇒ the site owner's name. */
  signature: string;
}
/** Always English and every installed language; also others that have a saved text. */
export type CertificateTexts = Record<AppLanguage, CertificateText>;

export const CERTIFICATE_FIELDS = ['heading', 'intro', 'outro', 'signature'] as const satisfies readonly (keyof CertificateText)[];
export const MAX_CERTIFICATE_TEXT = 120;

const standard = (lang: AppLanguage): CertificateText => ({ ...contentTexts('certificate', enCertificate, lang).text, signature: '' });
export const DEFAULT_CERTIFICATE_TEXTS: CertificateTexts = Object.fromEntries(INSTALLED_CODES.map((code) => [code, standard(code)]));

/** The language a certificate is written in: its own if there are texts in it, otherwise English. */
export function certificateLanguage(texts: CertificateTexts, language: AppLanguage): AppLanguage {
  return Object.keys(texts).includes(language) ? language : FALLBACK_LANGUAGE;
}

function cleanText(value: unknown, fallback: CertificateText): CertificateText {
  const v = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const field = (key: keyof CertificateText) => {
    const s = v[key];
    return typeof s === 'string' && s.trim() ? s.trim().slice(0, MAX_CERTIFICATE_TEXT) : fallback[key];
  };
  return { heading: field('heading'), intro: field('intro'), outro: field('outro'), signature: field('signature') };
}

/** Crash-safe: missing, broken or empty ⇒ the standard text. */
export function parseCertificateTexts(raw: string | null | undefined): CertificateTexts {
  let p: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? 'null');
    if (parsed && typeof parsed === 'object' && (parsed as { v?: unknown }).v === 1) p = parsed as Record<string, unknown>;
  } catch { /* broken ⇒ standard */ }
  // A language whose pack has been removed keeps its saved texts, for the certificates already issued in it.
  const saved = Object.keys(p).filter((code) => /^[a-z]{2}$/.test(code) && p[code] && typeof p[code] === 'object');
  return Object.fromEntries([...new Set([...INSTALLED_CODES, ...saved])].map((code) => [code, cleanText(p[code], DEFAULT_CERTIFICATE_TEXTS[code] ?? standard(code))]));
}

export function serializeCertificateTexts(texts: CertificateTexts): string {
  return JSON.stringify({ v: 1, ...parseCertificateTexts(JSON.stringify({ v: 1, ...texts })) });
}
