import { describe, it, expect } from 'vitest';
import { DESIGN_PRESETS } from './designPresets';
import { publicThemeVars } from './designTokens';
import { checkThemeContrast, CONTRAST_PAIRS } from './contrast';
import { FONT_DEFS } from './fonts';

/** Checks the color pairs in CONTRAST_PAIRS as well as body text and the header's main text (via a fallback variable). */
function failures(vars: Record<string, string>): string[] {
  const out: string[] = [];
  const all = checkThemeContrast(vars);
  // checkThemeContrast silently skips pairs that cannot be parsed – require that all pairs were checked.
  if (all.length !== CONTRAST_PAIRS.length) out.push(`checked ${all.length}/${CONTRAST_PAIRS.length} pairs`);
  for (const r of all) if (!r.ok) out.push(`${r.id} ${r.ratio.toFixed(2)}`);
  // Body text (--foreground) against background, section and card, by borrowing the "muted" pairs.
  const asText = checkThemeContrast({ ...vars, '--muted-foreground': vars['--foreground'] });
  for (const r of asText) {
    if (r.id.startsWith('mutedOn') && !r.ok) out.push(`foreground:${r.id} ${r.ratio.toFixed(2)}`);
  }
  // The header's main text against the header's background.
  const header = checkThemeContrast({ ...vars, '--header-fg-muted': vars['--header-fg'] });
  const h = header.find((r) => r.id === 'headerMuted');
  if (h && !h.ok) out.push(`headerFg ${h.ratio.toFixed(2)}`);
  return out;
}

describe('design presets', () => {
  it('have unique ids and set the preset field to their own id', () => {
    const ids = DESIGN_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of DESIGN_PRESETS) expect(p.tokens.preset).toBe(p.id);
  });

  it('use only fonts that exist in the registry', () => {
    for (const p of DESIGN_PRESETS) {
      expect(FONT_DEFS[p.tokens.typography.headingFont], p.id).toBeDefined();
      expect(FONT_DEFS[p.tokens.typography.bodyFont], p.id).toBeDefined();
    }
  });

  for (const p of DESIGN_PRESETS) {
    it(`${p.id} passes WCAG AA (4.5:1) for text, buttons and header`, () => {
      expect(failures(publicThemeVars(p.tokens))).toEqual([]);
    });
  }

  it('High contrast reaches AAA (7:1) for buttons and primary color as text', () => {
    const p = DESIGN_PRESETS.find((x) => x.id === 'high-contrast')!;
    const strict = checkThemeContrast(publicThemeVars(p.tokens), 7);
    for (const id of ['primaryTextOnPrimary', 'primaryOnBackground', 'primaryOnSection', 'accentTextOnAccent', 'accentOnBackground']) {
      expect(strict.find((r) => r.id === id)?.ok, id).toBe(true);
    }
  });
});
