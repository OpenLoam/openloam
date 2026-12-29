import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkThemeContrast, contrastRatio, hslToRgb, parseTriple } from './contrast';
import { DEFAULT_TOKENS, darkSurfaceVars, heroBlockText, parseDesignTokens, publicThemeVars, tokensToCssVars, type DesignTokens, type HeaderStyle } from './designTokens';
import { DESIGN_PRESETS, presetSwatches } from './designPresets';
import { LIGHT_AREAS, isLightArea } from './surface';
import { hslToHex } from './theme';

const dark = (extra: Partial<DesignTokens['colors']> = {}, rest: Partial<DesignTokens> = {}): DesignTokens => ({
  ...DEFAULT_TOKENS, ...rest, colors: { primary: '#3d664b', ...extra, surface: 'dark' },
});
const rgb = (vars: Record<string, string>, key: string) => hslToRgb(parseTriple(vars[key])!);

describe('dark surface', () => {
  it('every readable pair passes WCAG AA for all hues, saturations and lightnesses', () => {
    const failing: string[] = [];
    for (let h = 0; h < 360; h += 15) for (const s of [0, 30, 60, 100]) for (const l of [15, 45, 80]) {
      const primary = hslToHex(h, s, l);
      const accent = hslToHex((h + 180) % 360, s, l);
      const vars = publicThemeVars(dark({ primary, accent }));
      for (const r of checkThemeContrast(vars)) if (!r.ok) failing.push(`${primary} ${r.id} ${r.ratio.toFixed(2)}`);
      const bg = ['--background', '--section-bg', '--card'];
      for (const b of bg) if (contrastRatio(rgb(vars, '--destructive'), rgb(vars, b)) < 4.5) failing.push(`${primary} destructive on ${b}`);
      if (contrastRatio(rgb(vars, '--input'), rgb(vars, '--background')) < 3) failing.push(`${primary} input border`);
      // White text on the deep shade (header, hero buttons, primary-coloured sections)
      if (contrastRatio(rgb(vars, '--deep'), { r: 255, g: 255, b: 255 }) < 7) failing.push(`${primary} deep`);
    }
    expect(failing).toEqual([]);
  });

  it('every header style is readable', () => {
    for (const style of ['light', 'muted', 'dark', 'accent', 'transparent'] as HeaderStyle[]) {
      const bad = checkThemeContrast(publicThemeVars(dark({}, { header: { style } }))).filter((r) => !r.ok);
      expect(bad, style).toEqual([]);
    }
  });

  it('a light theme has no dark variables, and the light set is the same for both', () => {
    expect(darkSurfaceVars(DEFAULT_TOKENS)).toEqual({});
    expect(publicThemeVars(DEFAULT_TOKENS)).toEqual(tokensToCssVars(DEFAULT_TOKENS));
  });

  it('admin, which stays light, is readable and never gets the dark theme\'s own surface colours', () => {
    const t = dark({ primary: '#6FB89A', accent: '#E0A878', background: '#101010', sectionBg: '#181818' });
    const vars = tokensToCssVars(t);
    expect(parseTriple(vars['--background'])!.l).toBeGreaterThan(85);
    expect(parseTriple(vars['--section-bg'])!.l).toBeGreaterThan(85);
    const bad = checkThemeContrast(vars).filter((r) => !r.ok);
    expect(bad).toEqual([]);
  });

  it('only the value dark is stored; anything else is light', () => {
    const read = (surface: unknown) => parseDesignTokens(JSON.stringify({ v: 1, colors: { primary: '#123456', surface } })).colors;
    expect(read('dark').surface).toBe('dark');
    for (const v of ['light', 'black', 1, null, {}]) expect(read(v)).not.toHaveProperty('surface');
  });

  it('own surface colours are used only when they are dark enough', () => {
    expect(darkSurfaceVars(dark({ background: '#ffffff' }))['--background']).toBe(darkSurfaceVars(dark())['--background']);
    expect(darkSurfaceVars(dark({ background: '#101010' }))['--background']).toBe('0 0% 6%');
  });

  it('hero text is white on dark heroes and dark on a light solid hero', () => {
    expect(darkSurfaceVars(dark())['--hero-fg']).toBe('hsl(0 0% 100%)');
    expect(darkSurfaceVars(dark({}, { hero: { style: 'solid', solidColor: 'primary' } }))['--hero-fg']).toBe('hsl(var(--primary-foreground))');
    expect(heroBlockText(dark(), { background: 'contours' }).fg).toBe('hsl(0 0% 100%)');
  });

  it('the dark preset passes and shows its real background', () => {
    const p = DESIGN_PRESETS.find((x) => x.tokens.colors.surface === 'dark')!;
    expect(checkThemeContrast(publicThemeVars(p.tokens)).filter((r) => !r.ok)).toEqual([]);
    expect(presetSwatches(p.tokens)[2]).toMatch(/^#1[0-9a-f]1[0-9a-f]1[0-9a-f]$/);
  });
});

describe('where the dark surface applies', () => {
  it('admin and the participants\' area are light, similar addresses are not', () => {
    for (const p of ['/admin', '/app', '/app/kurs/x']) expect(isLightArea(p), p).toBe(true);
    for (const p of ['/', '/appar', '/administration', '/kurser/app']) expect(isLightArea(p), p).toBe(false);
  });
  it('the FOUC script in index.html has the same list', () => {
    const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
    const m = /\/\^\\\/\(([a-z|]+)\)\(\\\/\|\$\)\/\.test\(location\.pathname\)/.exec(html);
    expect(m?.[1].split('|').map((x) => `/${x}`)).toEqual([...LIGHT_AREAS]);
  });
});
