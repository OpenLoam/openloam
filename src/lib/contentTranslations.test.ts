import { describe, expect, it, vi } from 'vitest';
import {
  baseLanguage, cleanTranslations, foreignTextLang, localized, readText, translationsPayload, withTranslations, writeText, type Translations,
} from './contentTranslations';
import { localized as edgeLocalized } from '../../supabase/functions/_shared/contentTranslations';

type Row = { title: string; title_en: string | null; translations?: Translations };
const row = (title: string, title_en: string | null, de?: string): Row =>
  ({ title, title_en, translations: de === undefined ? {} : { de: { title: de } } });

describe('localized', () => {
  it.each([
    [row('sv', 'en', 'de'), 'sv', 'sv'], [row('sv', 'en', 'de'), 'en', 'en'], [row('sv', 'en', 'de'), 'de', 'de'],
    [row('sv', 'en'), 'de', 'en'], [row('sv', null), 'de', 'sv'], [row('sv', ''), 'en', 'sv'],
    [row('sv', '<p></p>', '<p> </p>'), 'de', 'sv'], [row('', 'en'), 'sv', ''], [{ title: 'sv', title_en: null }, 'de', 'sv'],
    [{ title: 'sv', title_en: null, translations: { de: null } } as unknown as Row, 'de', 'sv'],
  ])('%j in %s is %j, in the edge functions as well', (r, lang, want) => {
    expect(localized(r, 'title', lang)).toBe(want);
    expect(edgeLocalized(r, 'title', lang)).toBe(want);
  });
});

describe('foreignTextLang', () => {
  it.each([
    ['in the visitor\'s language', row('sv', 'en', 'de'), 'de', ['sv', 'en', 'de'], undefined],
    ['English instead', row('sv', 'en'), 'de', ['sv', 'en', 'de'], 'en'],
    ['Swedish instead', row('sv', null), 'en', ['sv', 'en'], 'sv'],
    ['the base column of a site without Swedish', row('Hallo', null), 'en', ['de', 'fi'], 'de'],
    ['no text at all', row('', null), 'en', ['sv', 'en'], undefined],
  ])('%s', (_, r, lang, offered, want) => {
    expect(foreignTextLang(r, 'title', lang, offered)).toBe(want);
  });
});

describe('forms', () => {
  it('Swedish is the base language if offered, then English, then the first one', () => {
    expect(baseLanguage(['de', 'sv', 'en'])).toBe('sv');
    expect(baseLanguage(['de', 'en'])).toBe('en');
    expect(baseLanguage(['de', 'fi'])).toBe('de');
  });

  it('with Swedish every language has its own place and the others are left alone', () => {
    const all = ['sv', 'en', 'de'];
    let r = row('sv', 'en');
    r = writeText(r, 'title', 'de', 'DE', all);
    r = writeText(r, 'title', 'en', 'EN', all);
    expect(r).toEqual({ title: 'sv', title_en: 'EN', translations: { de: { title: 'DE' } } });
    expect(readText(row('sv', null), 'title', 'en', all)).toBe('');
  });

  it('without Swedish the base column follows the base language', () => {
    let r = row('', null);
    for (const text of ['A', 'AB', 'ABC']) r = writeText(r, 'title', 'en', text, ['en', 'de']);
    expect(r).toMatchObject({ title: 'ABC', title_en: 'ABC' });
    r = writeText(row('', null), 'title', 'de', 'Nur', ['de']);
    expect(r).toMatchObject({ title: 'Nur', translations: { de: { title: 'Nur' } } });
  });

  it('a text only the base column has is shown and edited in the base language', () => {
    const r = row('Written as Swedish', null);
    expect(readText(r, 'title', 'en', ['en'])).toBe('Written as Swedish');
    expect(writeText(r, 'title', 'en', 'New', ['en'])).toMatchObject({ title: 'New', title_en: 'New' });
  });

  it('a Swedish text of its own survives while Swedish is switched off', () => {
    expect(writeText(row('Svensk', 'English'), 'title', 'en', 'New', ['en'])).toMatchObject({ title: 'Svensk', title_en: 'New' });
  });
});

describe('saving', () => {
  it('drops empty texts, sv/en and anything that is not text', () => {
    expect(cleanTranslations({ de: { title: ' T ', body: '<p></p>', x: 1 }, fi: { title: '' }, sv: { title: 'a' }, en: { title: 'b' }, xxx: { t: 'c' }, no: 'x' }))
      .toEqual({ de: { title: 'T' } });
    for (const broken of [null, undefined, 'x', []]) expect(cleanTranslations(broken)).toEqual({});
  });

  it('leaves the column out only when nothing is to be saved and the database may lack it', () => {
    expect(translationsPayload({}, { title: 'old row' })).toEqual({});
    expect(translationsPayload(undefined, null)).toEqual({});
    expect(translationsPayload({}, { translations: { de: { title: 'x' } } })).toEqual({ translations: {} });
    expect(translationsPayload({ de: { title: 'x' } }, null)).toEqual({ translations: { de: { title: 'x' } } });
  });
});

describe('withTranslations', () => {
  it('asks again without the column only when it is missing', async () => {
    const missing = vi.fn((column: string) => Promise.resolve(column ? { data: null, error: { code: '42703' } } : { data: [1], error: null }));
    expect(await withTranslations(missing)).toEqual({ data: [1], error: null });
    const other = vi.fn(() => Promise.resolve({ data: null, error: { code: '42501' } }));
    expect((await withTranslations(other)).error).toEqual({ code: '42501' });
    expect(other).toHaveBeenCalledTimes(1);
  });
});
