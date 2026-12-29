import { darkenToContrast, lightenToContrast } from '@/lib/contrast';

/** Converts a hex colour (#rrggbb) to HSL components */
export function hexToHslComponents(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      case b: h = ((r - g) / d + 4) / 6; break;
    }
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

/** Converts HSL components back to hex */
export function hslToHex(h: number, s: number, l: number): string {
  const sl = s / 100;
  const ll = l / 100;
  const a = sl * Math.min(ll, 1 - ll);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = ll - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * Generates the whole CSS variable palette from a primary hex colour.
 *
 * Strategy:
 * - Buttons/accent: use the chosen colour's own saturation (scaled) so that
 *   e.g. orange stays orange (not brown) and blue stays blue.
 * - Backgrounds/borders: strongly scaled-down saturation for a subtle tint.
 * - Greys (S < 15%): fall back to the default hue (green 140°).
 */
const DEFAULT_HUE = 140;

/**
 * `--input`: the border of fields and the surface of switches that are off. It is all that shows where they
 * are, so it must reach 3:1 against the surfaces, unlike `--border`, which only decorates.
 */
export function fieldBorder(border: string, surfaces: string[]): string {
  return darkenToContrast(border, surfaces, 3);
}

export function generateThemeCssVars(primaryHex: string): Record<string, string> {
  const { h, s, l } = hexToHslComponents(primaryHex);

  // Grey/achromatic colours lack a meaningful hue — use the default
  const hue = s < 15 ? DEFAULT_HUE : h;

  // Saturation for primary/accent: keep the chosen colour's intensity, only limit the max
  const sPrimary = Math.min(Math.max(s, 30), 85);
  const sAccent  = Math.min(Math.max(Math.round(s * 0.8), 25), 70);

  // Lightness for primary: clamp to 30–45% so that white text is always visible
  const lPrimary = Math.max(30, Math.min(45, l));
  // Accent: slightly lighter
  const lAccent  = Math.max(38, Math.min(55, lPrimary + 10));

  // Backgrounds/borders: strongly scaled-down saturation
  const sBg      = Math.round(Math.min(s * 0.4, 40));
  const sBorder  = Math.round(Math.min(s * 0.2, 22));

  // Helper: round and return an HSL string
  const hsl = (sat: number, lit: number) => `${hue} ${sat}% ${lit}%`;

  // Derived text colors must reach WCAG AA (4.5:1) on the derived surfaces. Only the
  // generated palette is darkened (same hue and saturation); explicit overrides are applied
  // later in tokensToCssVars and are never changed.
  const surfaces = [hsl(sBg, 94), hsl(sBg, 91), hsl(sBg, 88), hsl(sBorder, 90), '0 0% 100%'];
  const mutedForeground = darkenToContrast(hsl(sBorder, 45), surfaces);
  const accent = darkenToContrast(hsl(sAccent, lAccent), [...surfaces, '0 0% 100%']);

  return {
    '--background':                hsl(sBg,            94),
    '--foreground':                hsl(Math.min(s, 20), 10),
    '--card-foreground':           hsl(Math.min(s, 20), 10),
    '--popover-foreground':        hsl(Math.min(s, 20), 10),
    '--primary':                   hsl(sPrimary,       lPrimary),
    '--primary-foreground':        '0 0% 100%',
    '--secondary':                 hsl(sBg,            88),
    '--secondary-foreground':      hsl(sPrimary,       lPrimary),
    '--muted':                     hsl(sBorder,        90),
    '--muted-foreground':          mutedForeground,
    '--accent':                    accent,
    '--accent-foreground':         '0 0% 100%',
    '--border':                    hsl(sBorder,        84),
    '--input':                     fieldBorder(hsl(sBorder, 84), [hsl(sBg, 94), hsl(sBg, 91), '0 0% 100%']),
    '--ring':                      accent,
    '--section-bg':                hsl(sBg,            91),
    '--sidebar-background':        hsl(sPrimary,       20),
    '--sidebar-foreground':        hsl(sBg,            90),
    '--sidebar-accent':            hsl(sPrimary,       26),
    '--sidebar-accent-foreground': hsl(sBg,            90),
    '--sidebar-border':            hsl(sPrimary,       28),
    '--sidebar-ring':              hsl(sAccent,        58),
    '--hero-gradient':             `linear-gradient(135deg, hsl(${hue} ${sPrimary}% 20%), hsl(${hue} ${sAccent}% 36%))`,
  };
}

/** Text on light primary/accent surfaces in a dark theme. */
export const NEAR_BLACK = '0 0% 8%';

/**
 * The variables a dark surface replaces, from the same primary colour. The readable
 * combinations are guaranteed by construction (tested over all hues): primary and accent are
 * lightened, since they are also used as text, and get dark text on them.
 * `--deep` is a dark shade of the primary colour for areas with white text (header, hero, sections).
 */
export function generateDarkSurfaceVars(primaryHex: string, accentHex?: string): Record<string, string> {
  const { h, s, l } = hexToHslComponents(primaryHex);
  const hue = s < 15 ? DEFAULT_HUE : h;
  const sBg = Math.round(Math.min(s * 0.25, 18));
  const hsl = (sat: number, lit: number) => `${hue} ${sat}% ${lit}%`;

  const background = hsl(sBg, 9);
  const section = hsl(sBg, 13);
  const card = hsl(sBg, 14);
  const muted = hsl(sBg, 18);
  const secondary = hsl(sBg, 19);
  const foreground = hsl(Math.min(sBg, 12), 95);
  const surfaces = [background, section, card, muted, secondary];

  const readable = (color: string) => lightenToContrast(color, [...surfaces, NEAR_BLACK]);
  const clampL = (v: number) => Math.max(60, Math.min(74, v));
  const primary = readable(hsl(Math.min(Math.max(s, 25), 65), clampL(l)));
  const a = accentHex ? hexToHslComponents(accentHex) : { h: hue, s: Math.min(Math.max(Math.round(s * 0.8), 25), 60), l: 66 };
  const accent = readable(`${a.h} ${Math.min(a.s, 80)}% ${clampL(a.l)}%`);

  return {
    '--background': background,
    '--section-bg': section,
    '--foreground': foreground,
    '--card': card,
    '--card-foreground': foreground,
    '--popover': card,
    '--popover-foreground': foreground,
    '--primary': primary,
    '--primary-foreground': NEAR_BLACK,
    '--secondary': secondary,
    '--secondary-foreground': primary,
    '--muted': muted,
    '--muted-foreground': readable(hsl(Math.min(sBg, 12), 70)),
    '--accent': accent,
    '--accent-foreground': NEAR_BLACK,
    '--destructive': readable('0 75% 68%'),
    '--destructive-foreground': NEAR_BLACK,
    '--border': hsl(sBg, 26),
    // Form fields need a visible edge: 3:1 (WCAG 1.4.11).
    '--input': lightenToContrast(hsl(sBg, 40), [background, section, card], 3),
    '--ring': accent,
    '--deep': hsl(Math.min(Math.max(s, 25), 60), 22),
  };
}

/** Hue preview: returns hex for primary (L=32%) from the chosen colour */
export function previewPrimaryHex(brandHex: string): string {
  const { h } = hexToHslComponents(brandHex);
  return hslToHex(h, 25, 32);
}
