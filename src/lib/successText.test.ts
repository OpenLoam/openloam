import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config';
import { blend, checkThemeContrast, contrastRatio, hslToRgb, parseTriple, rgbToTriple, SUCCESS, SUCCESS_TINT } from './contrast';
import { DESIGN_PRESETS } from './designPresets';
import { DEFAULT_TOKENS, publicThemeVars, tokensToCssVars, type DesignTokens } from './designTokens';
import { hslToHex } from './theme';

const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
const staticVar = (name: string) => new RegExp(`${name}: ([^;]+);`).exec(css)?.[1];
const rgb = (triple: string) => hslToRgb(parseTriple(triple)!);
const SURFACES = ['--background', '--section-bg', '--card', '--muted'];

/** The surfaces where success text falls below 4.5:1, plain or with the success tint on top. */
function failures(vars: Record<string, string>): string[] {
  const fg = rgb(vars['--success-text']);
  return SURFACES.flatMap((key) => {
    const bg = rgb(vars[key] ?? '0 0% 100%');
    return [0, 0.05, SUCCESS_TINT]
      .filter((a) => contrastRatio(fg, blend(rgb(SUCCESS), a, bg)) < 4.5)
      .map((a) => `${key} tint ${a}`);
  });
}

describe('success as text', () => {
  const themes: [string, DesignTokens][] = [['default', DEFAULT_TOKENS], ...DESIGN_PRESETS.map((p): [string, DesignTokens] => [p.id, p.tokens])];

  it.each(themes)('%s: at least 4.5:1 on every surface, also tinted', (_id, tokens) => {
    expect(failures(publicThemeVars(tokens))).toEqual([]);
    // Admin and the participants' area use the light set, also in a dark theme.
    expect(failures(tokensToCssVars(tokens))).toEqual([]);
  });

  it('holds for any primary colour, light and dark', () => {
    const bad: string[] = [];
    for (let h = 0; h < 360; h += 20) for (const s of [0, 50, 100]) for (const l of [15, 50, 85]) {
      for (const surface of [undefined, 'dark'] as const) {
        const primary = hslToHex(h, s, l);
        const f = failures(publicThemeVars({ ...DEFAULT_TOKENS, colors: { primary, ...(surface ? { surface } : {}) } }));
        if (f.length) bad.push(`${primary} ${surface}: ${f.join()}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('is part of the contrast check, which warns when a theme makes it unreadable', () => {
    const ids = checkThemeContrast(tokensToCssVars(DEFAULT_TOKENS)).map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(['successOnBackground', 'successOnSection', 'successOnCard']));
    const old = checkThemeContrast({ ...tokensToCssVars(DEFAULT_TOKENS), '--success-text': SUCCESS });
    expect(old.filter((r) => !r.ok).map((r) => r.id)).toEqual(['successOnBackground', 'successOnSection', 'successOnCard']);
  });

  it('the static values in index.css are the same as the calculated ones, and the button colour is untouched', () => {
    expect(staticVar('--success')).toBe(SUCCESS);
    expect(staticVar('--success-text')).toBe(tokensToCssVars(DEFAULT_TOKENS)['--success-text']);
  });

  it('the text classes use the readable colour, backgrounds and borders the button colour', async () => {
    const source = css.slice(css.indexOf('@layer utilities'));
    const content = 'text-success hover:text-success text-success-foreground bg-success bg-success/10 border-success';
    const out = await postcss([tailwindcss({ ...tailwindConfig, content: [{ raw: content }] })])
      .process(`@tailwind utilities;\n${source}`, { from: undefined });
    const values: Record<string, Set<string>> = {};
    out.root.walkDecls(/^(color|background-color|border-color)$/, (d) => {
      const rule = (d.parent as { selector?: string }).selector ?? '';
      (values[rule] ??= new Set()).add(d.value);
    });
    const only = (selector: string) => [...(values[selector] ?? [])].map((v) => v.replace(/\s+/g, ''));
    expect(only('.text-success')).toEqual(['hsl(var(--success-text))']);
    expect(only('.hover\\:text-success:hover')).toEqual(['hsl(var(--success-text))']);
    expect(only('.text-success-foreground')).toEqual(['hsl(var(--success-foreground))']);
    expect(only('.bg-success')).toEqual(['hsl(var(--success))']);
    expect(only('.border-success')).toEqual(['hsl(var(--success))']);
  });
});

describe('rgbToTriple', () => {
  it('survives the round trip', () => {
    for (const c of [{ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }, { r: 120, g: 120, b: 120 }, { r: 200, g: 30, b: 90 }, { r: 12, g: 240, b: 101 }, { r: 90, g: 3, b: 250 }]) {
      expect(rgb(rgbToTriple(c))).toEqual(c);
    }
  });
});
