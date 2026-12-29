import { describe, expect, it } from 'vitest';
import {
  MIN_CONTRAST, blend, checkThemeContrast, contrastRatio, darkenToContrast, hslToRgb, parseHex, parseTriple,
} from './contrast';
import { DEFAULT_TOKENS, tokensToCssVars, type DesignTokens } from './designTokens';
import { DESIGN_PRESETS } from './designPresets';

const white = { r: 255, g: 255, b: 255 };

describe('contrastRatio', () => {
  it('gives 21 for black on white and 1 for the same color', () => {
    expect(contrastRatio({ r: 0, g: 0, b: 0 }, white)).toBeCloseTo(21, 5);
    expect(contrastRatio(white, white)).toBeCloseTo(1, 5);
  });
  it('matches known values', () => {
    expect(contrastRatio(parseHex('#5c8a83')!, parseHex('#f4f2ec')!)).toBeCloseTo(3.46, 1);
    expect(contrastRatio(white, parseHex('#0d9c86')!)).toBeCloseTo(3.43, 1);
    expect(contrastRatio(parseHex('#9db9b5')!, white)).toBeCloseTo(2.09, 1);
  });
});

describe('parseTriple / parseHex', () => {
  it('reads HSL triplets without hsl()', () => {
    expect(parseTriple('171 85% 33%')).toEqual({ h: 171, s: 85, l: 33 });
    expect(parseTriple('hsl(171 85% 33%)')).toBeNull();
    expect(parseTriple('nonsens')).toBeNull();
  });
  it('reads short and long hex, rejects anything else', () => {
    expect(parseHex('#fff')).toEqual(white);
    expect(parseHex('0d9c86')).toBeNull();
  });
});

describe('darkenToContrast', () => {
  it('leaves an approved color untouched', () => {
    expect(darkenToContrast('171 20% 20%', ['0 0% 100%'])).toBe('171 20% 20%');
  });
  it('keeps hue and saturation and reaches at least 4.5:1', () => {
    const out = darkenToContrast('171 17% 45%', ['40 20% 94%', '0 0% 100%']);
    const p = parseTriple(out)!;
    expect(p.h).toBe(171);
    expect(p.s).toBe(17);
    expect(p.l).toBeLessThan(45);
    expect(contrastRatio(hslToRgb(p), hslToRgb(parseTriple('40 20% 94%')!))).toBeGreaterThanOrEqual(MIN_CONTRAST);
  });
  it('never falls to black when the requirement cannot be met against all surfaces', () => {
    const out = darkenToContrast('171 85% 33%', ['0 0% 10%', '0 0% 100%']);
    const bgs = ['0 0% 10%', '0 0% 100%'].map((t) => hslToRgb(parseTriple(t)!));
    const ratio = (t: string) => Math.min(...bgs.map((b) => contrastRatio(hslToRgb(parseTriple(t)!), b)));
    expect(ratio(out)).toBeGreaterThanOrEqual(ratio('171 85% 33%'));
    expect(parseTriple(out)!.l).toBeGreaterThan(0);
  });
  it('returns the input on an invalid format', () => {
    expect(darkenToContrast('hsl(1 2% 3%)', ['0 0% 100%'])).toBe('hsl(1 2% 3%)');
  });
});

describe('blend', () => {
  it('blends a semi-transparent color over the background', () => {
    expect(blend({ r: 0, g: 0, b: 0 }, 0.5, white)).toEqual({ r: 128, g: 128, b: 128 });
  });
});

describe('checkThemeContrast', () => {
  const teal: DesignTokens = {
    ...DEFAULT_TOKENS,
    colors: { primary: '#0d9c86', accent: '#21baa3', background: '#f4f2ec' },
  };
  const failing = (t: DesignTokens) =>
    checkThemeContrast(tokensToCssVars(t)).filter((r) => !r.ok).map((r) => r.id);

  it('warns about a real theme with too little contrast', () => {
    const ids = failing(teal);
    // The generated muted text is AA-safe on the derived surfaces (so it does not fail here).
    expect(ids).toContain('primaryTextOnPrimary');
    expect(ids).toContain('accentOnBackground');
  });

  it('the default theme and derived palettes pass all pairs without autoContrast', () => {
    expect(failing(DEFAULT_TOKENS)).toEqual([]);
    for (const primary of ['#3d664b', '#0d9c86', '#c2410c', '#2563eb', '#808080']) {
      const ids = failing({ ...DEFAULT_TOKENS, colors: { primary } }).filter((id) => id.startsWith('muted') || id.startsWith('accent'));
      expect(ids, primary).toEqual([]);
    }
  });

  it('autoContrast makes the same theme pass without changing the hue', () => {
    const fixed = { ...teal, autoContrast: true };
    expect(failing(fixed)).toEqual([]);
    const before = tokensToCssVars(teal);
    const after = tokensToCssVars(fixed);
    for (const v of ['--muted-foreground', '--primary', '--accent']) {
      expect(parseTriple(after[v])!.h).toBe(parseTriple(before[v])!.h);
      expect(parseTriple(after[v])!.l).toBeLessThanOrEqual(parseTriple(before[v])!.l);
    }
  });

  it('autoContrast leaves the colors untouched on a dark background', () => {
    const dark: DesignTokens = { ...DEFAULT_TOKENS, colors: { primary: '#0D9C86', accent: '#21BAA3', background: '#1a1a1a' } };
    const a = tokensToCssVars({ ...dark, autoContrast: true });
    const b = tokensToCssVars(dark);
    for (const v of ['--muted-foreground', '--primary', '--accent']) expect(a[v]).toBe(b[v]);
  });

  it('autoContrast changes nothing without the flag', () => {
    expect(tokensToCssVars(teal)['--primary']).toBe(tokensToCssVars({ ...teal, autoContrast: false })['--primary']);
  });

  it('the Tillgänglig kontrast preset passes all pairs, also with a dark header', () => {
    const preset = DESIGN_PRESETS.find((p) => p.id === 'tillganglig-kontrast')!;
    expect(failing(preset.tokens)).toEqual([]);
    for (const style of ['dark', 'transparent', 'accent', 'muted'] as const) {
      expect(failing({ ...preset.tokens, header: { style } })).toEqual([]);
    }
  });

  it('warns about body text and header text with too low contrast (only warns, blocks nothing)', () => {
    const vars = { ...tokensToCssVars(DEFAULT_TOKENS), '--foreground': '0 0% 70%', '--header-fg': '0 0% 80%' };
    const bad = checkThemeContrast(vars).filter((r) => !r.ok).map((r) => r.id);
    expect(bad).toEqual(expect.arrayContaining(['foregroundOnBackground', 'foregroundOnSection', 'foregroundOnCard', 'headerText']));
    expect(checkThemeContrast(tokensToCssVars(DEFAULT_TOKENS)).every((r) => r.ok)).toBe(true);
  });

  it('handles semi-transparent header text', () => {
    const r = checkThemeContrast(tokensToCssVars({ ...DEFAULT_TOKENS, header: { style: 'dark' } }));
    expect(r.find((x) => x.id === 'headerMuted')).toBeDefined();
  });
});
