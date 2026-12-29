import { describe, expect, it } from 'vitest';
import { certificateLanguage, DEFAULT_CERTIFICATE_TEXTS, MAX_CERTIFICATE_TEXT, parseCertificateTexts, serializeCertificateTexts } from './text';
import { buildImagePdf } from './pdf';
import { headingColor, wrapLines } from './draw';
import { certificateUrl, formatIssuedOn, parseCertificateMode, verifyCertificate } from './store';
import { isPathAllowedWhileLocked } from '@/lib/siteLock';

describe('certificate text', () => {
  it('is the standard text when the setting is missing, broken or of another version', () => {
    for (const raw of [null, '', '{', '[]', 'null', '{"v":2,"sv":{"heading":"x"}}', '{"v":1,"sv":5}']) {
      expect(parseCertificateTexts(raw)).toEqual(DEFAULT_CERTIFICATE_TEXTS);
    }
  });

  it('keeps own text, falls back per field and limits the length', () => {
    const own = { ...DEFAULT_CERTIFICATE_TEXTS, sv: { heading: ' Diplom ', intro: '', outro: 'x'.repeat(500), signature: 'Kim' } };
    const { sv, en } = parseCertificateTexts(serializeCertificateTexts(own));
    expect(sv).toEqual({ heading: 'Diplom', intro: 'Härmed intygas att', outro: 'x'.repeat(MAX_CERTIFICATE_TEXT), signature: 'Kim' });
    expect(en).toEqual(DEFAULT_CERTIFICATE_TEXTS.en);
  });
});

describe('certificates in every language', () => {
  it('has the standard text of each installed pack, and writes in the language of the course', () => {
    const texts = parseCertificateTexts(null);
    expect(texts.es.heading).not.toBe(texts.en.heading);
    expect(certificateLanguage(texts, 'es')).toBe('es');
    expect(certificateLanguage(texts, 'xx')).toBe('en');
    expect(certificateLanguage(texts, 'constructor')).toBe('en');
  });

  it('keeps the texts of a language whose pack is gone, for certificates already issued', () => {
    const texts = parseCertificateTexts('{"v":1,"nl":{"heading":"Certificaat"},"es":{"heading":"Diploma"}}');
    expect(texts.nl.heading).toBe('Certificaat');
    expect(certificateLanguage(texts, 'nl')).toBe('nl');
    expect(parseCertificateTexts(serializeCertificateTexts(texts))).toEqual(texts);
  });
});

describe('the drawing', () => {
  const measure = (s: string) => s.length;
  it('wraps at words, and gives null when the text does not fit', () => {
    expect(wrapLines('one two three', 7, 2, measure)).toEqual(['one two', 'three']);
    expect(wrapLines('one two three', 7, 1, measure)).toBeNull();
    expect(wrapLines('extraordinary', 7, 2, measure)).toBeNull();
  });

  it('uses the theme colour only when it can be read on white', () => {
    expect(headingColor('#14532d')).toBe('#14532d');
    expect(headingColor('#fde047')).toBe('#1f2937');
  });
});

describe('buildImagePdf', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const bytes = buildImagePdf({
    jpeg, width: 2, height: 1, title: 'Intyg Åsa 😀', lang: 'sv-SE',
    text: [{ text: 'Åsa) Tj (x', y: 0.5 }, { text: 'Łukasz', y: 0.6 }],
    link: { url: 'https://x.se/intyg/1)(a', box: [0, 0, 1, 1] },
  });
  const pdf = Array.from(bytes, (b) => String.fromCharCode(b)).join('');

  it('has a cross-reference table that points at every object', () => {
    const start = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(start, start + 4)).toBe('xref');
    const offsets = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(8);
    offsets.forEach((o, i) => expect(pdf.slice(o, o + 8)).toBe(`${i + 1} 0 obj\n`));
  });

  it('contains the picture unchanged, with the right length', () => {
    expect(pdf).toContain(`/Length ${jpeg.length} >>\nstream\n${String.fromCharCode(...jpeg)}\nendstream`);
  });

  it('writes text as hex, so that a name can never become PDF code', () => {
    expect(pdf).toContain('<c573612920546a202878>');
    expect(pdf).toContain('<3f756b61737a>'); // Ł is not in Latin-1; the picture shows it
    expect(pdf).toContain('/Title <FEFF0049006E0074007900670020');
    expect(pdf).toContain('(https://x.se/intyg/1\\)\\(a)');
  });
});

describe('addresses, dates and rules', () => {
  it('uses the language of the certificate for the address, without double slashes', () => {
    expect(certificateUrl('https://x.se/', 'abc', 'sv')).toBe('https://x.se/intyg/abc');
    expect(certificateUrl('https://x.se', 'abc', 'en')).toBe('https://x.se/certificate/abc');
  });

  it('can be checked while the site is locked', () => {
    expect(isPathAllowedWhileLocked('/intyg/abc')).toBe(true);
    expect(isPathAllowedWhileLocked('/certificate/abc')).toBe(true);
  });

  it('shows the stored day in every time zone', () => {
    expect(formatIssuedOn('2026-01-02', 'sv')).toBe('2 januari 2026');
    expect(formatIssuedOn('nope', 'sv')).toBe('nope');
  });

  it('treats an unknown rule as off, and never asks the server about an address that is not an id', async () => {
    expect(parseCertificateMode('manual')).toBe('manual');
    expect(parseCertificateMode(undefined)).toBe('off');
    expect(await verifyCertificate("1' or 1=1")).toBeNull();
  });
});
