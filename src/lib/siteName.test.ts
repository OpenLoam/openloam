import { describe, expect, it } from 'vitest';
import { parseSiteTexts, siteTextsIn, siteTextValues } from './siteName';

const site = (settings: Record<string, string>) => ({ siteName: settings.site_name || 'Build', siteTagline: 'Build line', siteTexts: parseSiteTexts(settings) });
const ES = '{"v":1,"translations":{"es":{"name":"Mi escuela"}}}';

describe('the name of the site per language', () => {
  it('shows the own language, then English, then the saved one, then the one of the build', () => {
    const all = site({ site_name: 'Min skola', site_name_en: 'My school', site_translations: ES });
    expect(['sv', 'en', 'es', 'de'].map((l) => siteTextsIn(all, l).siteName)).toEqual(['Min skola', 'My school', 'Mi escuela', 'My school']);
    expect(siteTextsIn(site({ site_name: 'Min skola' }), 'es').siteName).toBe('Min skola');
    expect(siteTextsIn(site({}), 'es')).toEqual({ siteName: 'Build', siteTagline: 'Build line' });
  });

  it('a missing or broken setting gives no translations, and what is saved is read back', () => {
    for (const raw of ['', 'broken', '[]', '{"v":2,"translations":{"es":{"name":"x"}}}']) expect(parseSiteTexts({ site_translations: raw }).translations).toEqual({});
    const values = { site_name: 'A', site_name_en: '', site_tagline: 'B', site_tagline_en: 'C', site_translations: ES };
    expect(siteTextValues(parseSiteTexts(values))).toEqual(values);
    expect(siteTextValues(parseSiteTexts({})).site_translations).toBe('');
  });
});
