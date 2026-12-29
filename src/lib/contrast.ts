/**
 * WCAG contrast for the theme's colours. Pure functions without dependencies, so that both
 * `designTokens.ts` (automatic darkening) and the Design tab (warning) can use them.
 *
 * The format trap: shadcn variables (`--primary`, `--muted-foreground`, …) are HSL triplets
 * WITHOUT `hsl()`, e.g. `"171 85% 33%"`. Other values can be `hsl(var(--x) / 0.72)`.
 */

/** Minimum contrast for body text (WCAG 2.1 AA). */
export const MIN_CONTRAST = 4.5;

export type Rgb = { r: number; g: number; b: number };
export type Hsl = { h: number; s: number; l: number };

/** Parses `"171 85% 33%"` (HSL triplet without hsl()). Invalid ⇒ null. */
export function parseTriple(value: string): Hsl | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%\s*$/.exec(value);
  return m ? { h: Number(m[1]), s: Number(m[2]), l: Number(m[3]) } : null;
}

export function formatTriple({ h, s, l }: Hsl): string {
  return `${h} ${s}% ${l}%`;
}

/** RGB to an HSL triplet. Keeps decimals, so that a blended colour survives the round trip. */
export function rgbToTriple({ r, g, b }: Rgb): string {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const d = max - Math.min(rn, gn, bn);
  const l = max - d / 2;
  const h = d === 0 ? 0 : max === rn ? ((gn - bn) / d + 6) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const round = (v: number) => Number(v.toFixed(2));
  return formatTriple({ h: round(h * 60), s: round(s * 100), l: round(l * 100) });
}

/** Parses `#rgb` / `#rrggbb`. Invalid ⇒ null. */
export function parseHex(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const full = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  const sl = s / 100;
  const ll = l / 100;
  const a = sl * Math.min(ll, 1 - ll);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (ll - a * Math.max(Math.min(k - 3, 9 - k, 1), -1)));
  };
  return { r: f(0), g: f(8), b: f(4) };
}

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance({ r, g, b }: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio 1–21 between two opaque colours. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Places `fg` with the given opacity on top of an opaque `bg`. */
export function blend(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const mix = (f: number, b: number) => Math.round(f * alpha + b * (1 - alpha));
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b) };
}

/**
 * Lowers the lightness (same hue and saturation) until `fg` reaches `min` against all
 * backgrounds. The lightness is an integer. A colour that already passes is returned unchanged;
 * if even 0 % does not suffice, the darkest variant is returned.
 */
export function darkenToContrast(fg: string, backgrounds: string[], min = MIN_CONTRAST): string {
  const base = parseTriple(fg);
  const bgs = backgrounds.map(parseTriple).filter((x): x is Hsl => x !== null).map(hslToRgb);
  if (!base || bgs.length === 0) return fg;
  const worst = (l: number) => {
    const rgb = hslToRgb({ ...base, l });
    return Math.min(...bgs.map((bg) => contrastRatio(rgb, bg)));
  };
  const start = Math.floor(base.l);
  if (worst(start) >= min) return fg;
  for (let l = start - 1; l >= 0; l--) {
    if (worst(l) >= min) return formatTriple({ ...base, l });
  }
  // No lightness meets the requirement against all surfaces: take the one with the highest minimum contrast,
  // but never a worse colour than the original.
  let best = start;
  let bestRatio = worst(start);
  for (let l = 0; l <= 100; l++) {
    const r = worst(l);
    if (r > bestRatio) { best = l; bestRatio = r; }
  }
  return best === start ? fg : formatTriple({ ...base, l: best });
}

/**
 * The opacity for paler text in `fg` on `bg`: `start`, or as much more as it takes to reach `min`.
 * 1 when not even the full colour reaches it.
 */
export function readableAlpha(fg: string, bg: string, start: number, min = MIN_CONTRAST): number {
  const text = parseTriple(fg);
  const surface = parseTriple(bg);
  if (!text || !surface) return start;
  const [f, b] = [hslToRgb(text), hslToRgb(surface)];
  for (let pct = Math.round(start * 100); pct < 100; pct++) {
    if (contrastRatio(blend(f, pct / 100, b), b) >= min) return pct / 100;
  }
  return 1;
}

/** Mirror of `darkenToContrast` for dark surfaces: raises the lightness until `fg` reaches `min`. */
export function lightenToContrast(fg: string, backgrounds: string[], min = MIN_CONTRAST): string {
  const base = parseTriple(fg);
  const bgs = backgrounds.map(parseTriple).filter((x): x is Hsl => x !== null).map(hslToRgb);
  if (!base || bgs.length === 0) return fg;
  const passes = (l: number) => {
    const rgb = hslToRgb({ ...base, l });
    return bgs.every((bg) => contrastRatio(rgb, bg) >= min);
  };
  if (passes(base.l)) return fg;
  for (let l = Math.ceil(base.l); l <= 100; l++) if (passes(l)) return formatTriple({ ...base, l });
  return formatTriple({ ...base, l: 100 });
}

/** The success colour (buttons and tints): the same in every theme, see `--success` in `index.css`. */
export const SUCCESS = '112 52% 67%';
/** The strongest tint of it (`bg-success/10`) that success text is put on. */
export const SUCCESS_TINT = 0.1;

/**
 * `--success-text`: success as text. `--success` itself is far too light for that. Same hue, adjusted until
 * it reaches 4.5:1 on the given surfaces, both plain and with the success tint on top.
 */
export function successText(surfaces: string[], dark = false): string {
  const tint = hslToRgb(parseTriple(SUCCESS)!);
  const all = surfaces.flatMap((s) => {
    const bg = parseTriple(s);
    return bg ? [s, rgbToTriple(blend(tint, SUCCESS_TINT, hslToRgb(bg)))] : [];
  });
  return dark ? lightenToContrast(SUCCESS, all) : darkenToContrast('112 52% 30%', all);
}

/** Colour pairs checked in the Design tab. `id` gives the translation key `design.contrast.pairs.<id>`. */
export const CONTRAST_PAIRS = [
  { id: 'foregroundOnBackground', fg: '--foreground', bg: '--background' },
  { id: 'foregroundOnSection', fg: '--foreground', bg: '--section-bg' },
  { id: 'foregroundOnCard', fg: '--foreground', bg: '--card' },
  { id: 'mutedOnBackground', fg: '--muted-foreground', bg: '--background' },
  { id: 'mutedOnSection', fg: '--muted-foreground', bg: '--section-bg' },
  { id: 'mutedOnCard', fg: '--muted-foreground', bg: '--card' },
  { id: 'primaryTextOnPrimary', fg: '--primary-foreground', bg: '--primary' },
  { id: 'primaryOnBackground', fg: '--primary', bg: '--background' },
  { id: 'primaryOnSection', fg: '--primary', bg: '--section-bg' },
  { id: 'primaryOnCard', fg: '--primary', bg: '--card' },
  { id: 'primaryOnSecondary', fg: '--primary', bg: '--secondary' },
  { id: 'accentTextOnAccent', fg: '--accent-foreground', bg: '--accent' },
  { id: 'accentOnBackground', fg: '--accent', bg: '--background' },
  { id: 'accentOnSection', fg: '--accent', bg: '--section-bg' },
  { id: 'accentOnCard', fg: '--accent', bg: '--card' },
  { id: 'successOnBackground', fg: '--success-text', bg: '--background' },
  { id: 'successOnSection', fg: '--success-text', bg: '--section-bg' },
  { id: 'successOnCard', fg: '--success-text', bg: '--card' },
  { id: 'headerText', fg: '--header-fg', bg: '--header-bg' },
  { id: 'headerMuted', fg: '--header-fg-muted', bg: '--header-bg' },
] as const;

export type ContrastPairId = (typeof CONTRAST_PAIRS)[number]['id'];
export type ContrastResult = { id: ContrastPairId; ratio: number; ok: boolean };

/** Fallback for variables that exist only in `index.css` (not in generated tokens). */
const STATIC_FALLBACK: Record<string, string> = { '--card': '0 0% 100%' };

type Resolved = { rgb: Rgb; alpha: number };

function resolve(value: string | undefined, vars: Record<string, string>, depth = 0): Resolved | null {
  if (!value || depth > 4) return null;
  const triple = parseTriple(value);
  if (triple) return { rgb: hslToRgb(triple), alpha: 1 };
  // hsl(var(--x)) or hsl(var(--x) / 0.72) or hsl(H S% L% / a)
  const m = /^hsl\(\s*(var\(\s*(--[\w-]+)\s*\)|[^/)]+?)\s*(?:\/\s*([\d.]+))?\s*\)$/.exec(value.trim());
  if (!m) return null;
  const inner = m[2] ? resolve(vars[m[2]] ?? STATIC_FALLBACK[m[2]], vars, depth + 1) : resolve(m[1], vars, depth + 1);
  if (!inner) return null;
  return { rgb: inner.rgb, alpha: (m[3] !== undefined ? Number(m[3]) : 1) * inner.alpha };
}

/**
 * Checks the theme's most important colour pairs against WCAG AA (4.5:1) based on the finished
 * variable set from `tokensToCssVars`. Semi-transparent colours (the header)
 * are laid over the page background before the contrast is computed. Pairs that cannot be parsed are skipped.
 */
export function checkThemeContrast(vars: Record<string, string>, min = MIN_CONTRAST): ContrastResult[] {
  const page = resolve(vars['--background'], vars)?.rgb ?? { r: 255, g: 255, b: 255 };
  const results: ContrastResult[] = [];
  for (const pair of CONTRAST_PAIRS) {
    const bg = resolve(vars[pair.bg] ?? STATIC_FALLBACK[pair.bg], vars);
    const fg = resolve(vars[pair.fg] ?? STATIC_FALLBACK[pair.fg], vars);
    if (!bg || !fg) continue;
    const bgRgb = bg.alpha < 1 ? blend(bg.rgb, bg.alpha, page) : bg.rgb;
    const fgRgb = fg.alpha < 1 ? blend(fg.rgb, fg.alpha, bgRgb) : fg.rgb;
    const ratio = contrastRatio(fgRgb, bgRgb);
    results.push({ id: pair.id, ratio, ok: ratio >= min });
  }
  return results;
}
