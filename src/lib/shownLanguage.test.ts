import { describe, expect, it } from 'vitest';
import { localized } from '@/lib/contentTranslations';
import { shownLanguage } from '@/lib/shownLanguage';

describe('shownLanguage', () => {
  const OFFERED = ['sv', 'de', 'en'];
  const rows = [
    { title: 'sv', title_en: 'en', translations: { de: { title: 'de' } } },
    { title: 'sv', title_en: 'en', translations: {} },
    { title: 'sv', title_en: ' ', translations: { de: { title: 'de' } } },
    { title: 'sv', title_en: null },
  ];

  it('names the language of the title that localized() shows', () => {
    for (const row of rows) for (const lang of OFFERED) expect(shownLanguage(row, lang, OFFERED)).toBe(localized(row, 'title', lang));
  });

  it('never names a language the site does not offer', () => {
    expect(shownLanguage({ title: 'x', title_en: null }, 'en', ['en'])).toBe('en');
    expect(shownLanguage({ title: 'x', title_en: null }, 'de', ['de'])).toBe('de');
    expect(shownLanguage({ title: 'x', title_en: 'y' }, 'sv', ['sv'])).toBe('sv');
  });
});
