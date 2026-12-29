import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blend, contrastRatio, hslToRgb, parseTriple, readableAlpha } from './contrast';
import { DESIGN_PRESETS } from './designPresets';
import { DEFAULT_TOKENS, tokensToCssVars, type DesignTokens } from './designTokens';
import { fieldBorder } from './theme';

const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
const staticVar = (name: string) => new RegExp(`${name}: ([^;]+);`).exec(css)![1];
const rgb = (triple: string) => hslToRgb(parseTriple(triple)!);
const WHITE = '0 0% 100%';
const DEFAULT_PRIMARY = '140 25% 32%';
const themes: [string, DesignTokens][] = [['default', DEFAULT_TOKENS], ...DESIGN_PRESETS.map((p): [string, DesignTokens] => [p.id, p.tokens])];

describe('fields and switches', () => {
  it.each(themes)('%s: the border reaches 3:1 on the page, a section and a card', (_id, tokens) => {
    const vars = tokensToCssVars(tokens);
    for (const surface of [vars['--background'], vars['--section-bg'], WHITE]) {
      expect(contrastRatio(rgb(vars['--input']), rgb(surface))).toBeGreaterThanOrEqual(3);
    }
  });

  it('the static value is the calculated one', () => {
    expect(staticVar('--input')).toBe(fieldBorder(staticVar('--border'), [staticVar('--background'), staticVar('--section-bg'), WHITE]));
  });
});

describe('error text', () => {
  it.each(themes)('%s: reaches 4.5:1 on the page and a card, also on its own tint', (_id, tokens) => {
    const vars = tokensToCssVars(tokens);
    const red = rgb(staticVar('--destructive'));
    for (const surface of [vars['--background'], WHITE].map(rgb)) for (const tint of [0, 0.1]) {
      expect(contrastRatio(red, blend(red, tint, surface))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('links in a coloured header', () => {
  it('are paler only as far as they can still be read', () => {
    expect(readableAlpha(WHITE, '140 30% 15%', 0.72)).toBe(0.72);
    const alpha = readableAlpha(WHITE, DEFAULT_PRIMARY, 0.72);
    expect(alpha).toBeGreaterThan(0.72);
    expect(contrastRatio(blend(rgb(WHITE), alpha, rgb(DEFAULT_PRIMARY)), rgb(DEFAULT_PRIMARY))).toBeGreaterThanOrEqual(4.5);
    // Not even white reaches it on this one
    expect(readableAlpha(WHITE, '50 90% 60%', 0.72)).toBe(1);
  });
});
