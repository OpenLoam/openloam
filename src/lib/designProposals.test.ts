import { describe, it, expect } from 'vitest';
import { applyDesignChanges } from './designProposals';
import { parseDesignTokens, type DesignTokens } from './designTokens';

const current: DesignTokens = parseDesignTokens(JSON.stringify({
  v: 1, preset: 'forest',
  colors: { primary: '#112233', accent: '#445566', surface: 'dark' },
  hero: { style: 'image', imageUrl: 'https://a.test/b.jpg' },
  header: { style: 'dark', layout: 'logoCenter', linkStyle: 'pill' },
  pageHeroes: { om: { show: false } },
  autoContrast: true, sectionDefaults: { align: 'center' },
}), null);

describe('applyDesignChanges', () => {
  it('changes only what is proposed and drops the preset mark', () => {
    const t = applyDesignChanges(current, { shape: { radius: 3 }, header: { style: 'light' } });
    expect(t).toEqual({ ...current, preset: undefined, shape: { ...current.shape, radius: 3 }, header: { ...current.header, style: 'light' } });
  });

  it('null and light mean automatic', () => {
    const t = applyDesignChanges(current, { colors: { accent: null, surface: 'light' }, autoContrast: false });
    expect([t.colors.accent, t.colors.surface, t.autoContrast]).toEqual([undefined, undefined, undefined]);
  });

  it('ignores what a proposal may not contain, even if it is in the database', () => {
    const t = applyDesignChanges(current, {
      colors: { primary: 'red;}', accent: 'url(x)' }, typography: { headingFont: 'comic-sans' },
      hero: { style: 'image', imageUrl: 'https://evil.test/x.png' }, header: { layout: 'standard' }, pageHeroes: {}, css: 'x',
    });
    expect(t.colors).toEqual(current.colors);
    expect(t.hero).toEqual(current.hero);
    expect(t.header).toEqual(current.header);
    expect(t.pageHeroes).toEqual(current.pageHeroes);
    expect('css' in t).toBe(false);
  });

  it('does not change the theme it starts from', () => {
    const before = JSON.stringify(current);
    applyDesignChanges(current, { colors: { primary: '#ffffff', accent: null } });
    expect(JSON.stringify(current)).toBe(before);
  });
});
