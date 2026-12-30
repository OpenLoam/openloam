import { fieldBorder, generateDarkSurfaceVars, generateThemeCssVars, hexToHslComponents } from './theme';
import { FONT_DEFS } from './fonts';
import { contoursSvg, HORIZON_HEIGHT, horizonSvg } from './heroPatterns';
import {
  parseBlockDefaults, parseSectionDefaults, type BlockDefaults,
} from './blocks/blockDefaults';
import type { SectionStyle } from './blocks/sectionStyle';
import { contrastRatio, darkenToContrast, hslToRgb, parseHex, parseTriple, readableAlpha, successText, type Rgb } from './contrast';

export type FontId =
  | 'istok-web' | 'karla' | 'public-sans' | 'work-sans' | 'josefin-sans' | 'raleway' | 'zen-kaku-gothic-new'
  | 'frank-ruhl-libre' | 'fraunces' | 'cormorant-garamond' | 'lora' | 'zen-old-mincho'
  | 'inter' | 'dm-sans' | 'playfair-display' | 'merriweather' | 'abril-fatface' | 'bebas-neue' | 'oswald'
  | 'caveat' | 'pacifico' | 'kalam' | 'jetbrains-mono' | 'ibm-plex-mono' | 'space-mono';

export type HeroStyle = 'solid' | 'gradient' | 'image' | 'contours' | 'horizon';
/** Solid hero: a theme colour (follows the theme) or a completely free colour. */
export type HeroSolidColor = 'primary' | 'dark' | 'muted' | 'background' | { custom: string };
export const HERO_SOLID_THEME_COLORS = ['primary', 'dark', 'muted', 'background'] as const;
export const DEFAULT_HERO_SOLID_COLOR: HeroSolidColor = 'primary';

/** Validates a stored value. Unknown or invalid hex ⇒ default ('primary'). */
export function parseHeroSolidColor(v: unknown): HeroSolidColor {
  if ((HERO_SOLID_THEME_COLORS as readonly unknown[]).includes(v)) return v as HeroSolidColor;
  if (v && typeof v === 'object') {
    const c = (v as { custom?: unknown }).custom;
    if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c.trim())) return { custom: c.trim().toLowerCase() };
  }
  return DEFAULT_HERO_SOLID_COLOR;
}
export type HeaderStyle = 'light' | 'dark' | 'transparent' | 'accent' | 'muted';
export const HEADER_STYLE_IDS: readonly HeaderStyle[] = ['light', 'muted', 'dark', 'accent', 'transparent'];
/** Where the logo and menu items are placed. All have the same height (72px), so the hero offset works. */
export type HeaderLayout = 'standard' | 'linksRight' | 'logoCenter';
export const HEADER_LAYOUTS: readonly HeaderLayout[] = ['standard', 'linksRight', 'logoCenter'];
/** How menu items are marked on hover and for the page you are on. */
export type HeaderLinkStyle = 'plain' | 'underline' | 'pill';
export const HEADER_LINK_STYLES: readonly HeaderLinkStyle[] = ['plain', 'underline', 'pill'];
/** Header styles with light text (dark or coloured background). */
export function headerOnDark(style: HeaderStyle): boolean {
  return style === 'dark' || style === 'transparent' || style === 'accent';
}

export type PageId = 'start' | 'tjanster' | 'blogg' | 'kurser' | 'om' | 'gemenskap' | 'kontakt';
export const PAGE_IDS: PageId[] = ['start', 'tjanster', 'blogg', 'kurser', 'om', 'gemenskap', 'kontakt'];

/** Per-page hero override. Omitted field ⇒ inherit from the standard hero (`tokens.hero`). */
export type PageHero = {
  show?: boolean;
  style?: HeroStyle;
  imageUrl?: string;
  overlayColor?: string;
  overlayOpacity?: number;
  solidColor?: HeroSolidColor;
};

/** If no `show` is given: which pages have a hero strip by default. */
export const DEFAULT_PAGE_HERO_SHOW: Record<PageId, boolean> = {
  start: true,
  tjanster: true,
  blogg: true,
  kurser: true,
  om: true,
  gemenskap: true,
  kontakt: true,
};

const HERO_STYLES = ['solid', 'gradient', 'image', 'contours', 'horizon'] as const;

/** How much the public pages move. */
export const MOTION_LEVELS = ['calm', 'lively'] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];

export type DesignTokens = {
  v: 1;
  preset?: string;
  colors: {
    primary: string;      // hex, required
    accent?: string;      // hex — omitted ⇒ generated from primary
    background?: string;  // hex — omitted ⇒ generated
    sectionBg?: string;   // hex — omitted ⇒ generated
    /** Omitted ⇒ light. 'dark' ⇒ the public pages are drawn on a dark surface. */
    surface?: 'dark';
  };
  typography: {
    headingFont: FontId;
    bodyFont: FontId;
    baseSize: 15 | 16 | 17 | 18;
    headingWeight: 400 | 500 | 600 | 700;
    headingTracking: 'tight' | 'normal' | 'wide';
  };
  shape: {
    radius: number;       // px, 0–24
    shadow: 'none' | 'soft' | 'medium';
    buttonStyle: 'square' | 'rounded' | 'pill';
  };
  layout: {
    sectionSpacing: 'compact' | 'normal' | 'airy';
    contentWidth: 'narrow' | 'normal' | 'wide';
  };
  hero: {
    style: HeroStyle;
    imageUrl?: string;
    overlayColor?: string;
    overlayOpacity?: number;  // 0–0.9
    /** Colour for the 'solid' style. Omitted ⇒ 'primary'. */
    solidColor?: HeroSolidColor;
  };
  header: {
    style: HeaderStyle;
    /** Omitted ⇒ 'standard'. */
    layout?: HeaderLayout;
    /** Omitted ⇒ 'plain'. */
    linkStyle?: HeaderLinkStyle;
  };
  /** Omitted ⇒ none: the pages stand still. */
  motion?: MotionLevel;
  /** Per-page hero overrides. Omitted page ⇒ inherits the standard hero entirely. */
  pageHeroes?: Partial<Record<PageId, PageHero>>;
  /**
   * Omitted/false ⇒ the colours are used as they are. true ⇒ muted-foreground, primary and accent
   * are darkened (same hue) so that text passes WCAG AA (4.5:1) against the theme's backgrounds.
   */
  autoContrast?: boolean;
  /** What "Standard" means for sections and blocks. Omitted field ⇒ the built-in value. */
  sectionDefaults?: Partial<SectionStyle>;
  blockDefaults?: Partial<BlockDefaults>;
};

/** A fully resolved hero (standard + any per-page override) including the display flag. */
export type ResolvedHero = {
  show: boolean;
  style: HeroStyle;
  imageUrl?: string;
  overlayColor?: string;
  overlayOpacity?: number;
  solidColor?: HeroSolidColor;
};

/**
 * Resolves a page's hero: the per-page override is laid on top of the standard hero
 * (`tokens.hero`), field by field. Omitted field in the override ⇒ inherit.
 */
export function resolvePageHero(t: DesignTokens, page: PageId): ResolvedHero {
  const o = t.pageHeroes?.[page] ?? {};
  return {
    show: o.show ?? DEFAULT_PAGE_HERO_SHOW[page],
    style: o.style ?? t.hero.style,
    imageUrl: o.imageUrl ?? t.hero.imageUrl,
    overlayColor: o.overlayColor ?? t.hero.overlayColor,
    overlayOpacity: o.overlayOpacity ?? t.hero.overlayOpacity,
    solidColor: o.solidColor ?? t.hero.solidColor,
  };
}

export const DEFAULT_TOKENS: DesignTokens = {
  v: 1,
  colors: { primary: '#3d664b' },
  typography: {
    headingFont: 'istok-web',
    bodyFont: 'istok-web',
    baseSize: 16,
    headingWeight: 700,
    headingTracking: 'normal',
  },
  shape: { radius: 12, shadow: 'soft', buttonStyle: 'rounded' },
  layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
  hero: { style: 'gradient' },
  header: { style: 'light' },
};

const TRACKING_MAP: Record<DesignTokens['typography']['headingTracking'], string> = {
  tight: '-0.02em',
  normal: '-0.01em',
  wide: '0.02em',
};

const SECTION_PY_MAP: Record<DesignTokens['layout']['sectionSpacing'], string> = {
  compact: '3rem',
  normal: '4rem',
  airy: '6rem',
};

const CONTENT_WIDTH_MAP: Record<DesignTokens['layout']['contentWidth'], string> = {
  narrow: '1100px',
  normal: '1400px',
  wide: '1600px',
};

const BTN_RADIUS_MAP: Record<DesignTokens['shape']['buttonStyle'], string> = {
  square: '2px',
  rounded: 'var(--radius)',
  pill: '999px',
};

function shadowVars(shadow: DesignTokens['shape']['shadow']): { base: string; hover: string } {
  switch (shadow) {
    case 'none':
      return { base: 'none', hover: 'none' };
    case 'medium':
      return {
        base: '0 2px 6px hsl(140 20% 10% / 0.10), 0 8px 28px hsl(140 20% 10% / 0.10)',
        hover: '0 6px 14px hsl(140 20% 10% / 0.14), 0 18px 44px hsl(140 20% 10% / 0.14)',
      };
    case 'soft':
    default:
      return {
        base: '0 1px 3px hsl(140 20% 10% / 0.07), 0 4px 16px hsl(140 20% 10% / 0.05)',
        hover: '0 4px 8px hsl(140 20% 10% / 0.09), 0 12px 32px hsl(140 20% 10% / 0.09)',
      };
  }
}

/** hex → "H S% L%" triplet (shadcn format). */
function hexToTriple(hex: string): string {
  const { h, s, l } = hexToHslComponents(hex);
  return `${h} ${s}% ${l}%`;
}

/** Only https URLs are allowed; quotation marks are sanitised away. Invalid ⇒ null. */
function sanitizeImageUrl(url: string | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  if (/["'\\)]/.test(trimmed)) return null; // block characters that break out of url("...")
  return trimmed;
}

/** On saving: invalid free colour (half-typed hex) ⇒ `primary`, so that the stored value is always valid. */
export function sanitizeHeroSolidColor(hero: DesignTokens['hero']): DesignTokens['hero'] {
  if (hero.solidColor === undefined) return hero;
  return { ...hero, solidColor: parseHeroSolidColor(hero.solidColor) };
}

/** CSS colour for a solid hero. Theme colours follow the theme's variables (HSL triplets ⇒ `hsl(var(--x))`). */
function heroSolidCss(color: HeroSolidColor | undefined, tokens: DesignTokens): string {
  const c = parseHeroSolidColor(color);
  if (typeof c === 'object') return c.custom;
  if (c === 'dark') {
    const { h, s } = hexToHslComponents(tokens.colors.primary);
    return `hsl(${h} ${s}% 16%)`;
  }
  if (c === 'muted') return 'hsl(var(--section-bg))';
  if (c === 'background') return 'hsl(var(--background))';
  return 'hsl(var(--primary))';
}

/** The hero's background colour as RGB when it is a solid hero; otherwise (or invalid free colour) null. */
function heroSolidRgb(hero: ResolvedHero, tokens: DesignTokens, vars: Record<string, string>): Rgb | null {
  if (hero.style !== 'solid') return null;
  // Free colour that is not yet valid hex: no calculation (the preview then shows primary).
  if (typeof hero.solidColor === 'object' && hero.solidColor !== null && typeof parseHeroSolidColor(hero.solidColor) !== 'object') return null;
  const c = parseHeroSolidColor(hero.solidColor);
  if (typeof c === 'object') return parseHex(c.custom);
  if (c === 'dark') {
    const { h, s } = hexToHslComponents(tokens.colors.primary);
    return hslToRgb({ h, s, l: 16 });
  }
  const key = c === 'muted' ? '--section-bg' : c === 'background' ? '--background' : '--primary';
  const triple = parseTriple(vars[key] ?? '');
  return triple ? hslToRgb(triple) : null;
}

/** The hero's text colours. All three are complete CSS values (`hsl(var(--x))`), not HSL triplets. */
export type HeroText = {
  /** Heading and body text (`--hero-fg`). */
  fg: string;
  /** Muted text, e.g. subtitle (`--hero-fg-muted`). */
  muted: string;
  /** Text on hero buttons that have `fg` as background (`--hero-fg-inverse`). */
  inverse: string;
};

const LIGHT_HERO_TEXT: HeroText = {
  fg: 'hsl(var(--primary-foreground))',
  muted: 'hsl(var(--primary-foreground) / 0.9)',
  inverse: 'hsl(var(--primary))',
};
const LIGHT_HERO_TEXT_ON_DARK_SURFACE: HeroText = {
  fg: 'hsl(0 0% 100%)',
  muted: 'hsl(0 0% 100% / 0.9)',
  inverse: 'hsl(var(--deep))',
};
const DARK_HERO_TEXT: HeroText = {
  fg: 'hsl(var(--foreground))',
  muted: 'hsl(var(--foreground) / 0.9)',
  inverse: 'hsl(var(--background))',
};

/**
 * Picks the hero's text colour based on the background. Light text (`--primary-foreground`) is the
 * default. Only a solid hero can be light enough to require dark text (`--foreground`):
 * then the colour that gives the highest contrast wins, but light text is kept as long as it passes 4.5:1.
 * Gradient, contours, horizon and image with overlay are always drawn dark (the gradient
 * is derived from the primary colour, the overlay sits at 14 % lightness) and keep light text.
 * `ratio` is the contrast against the chosen colour (null when the hero is not solid).
 */
export function pickHeroText(
  hero: ResolvedHero, tokens: DesignTokens, vars: Record<string, string>,
): HeroText & { ratio: number | null } {
  const bg = heroSolidRgb(hero, tokens, vars);
  // On a dark surface primary is light with dark text, so white and near-black change places.
  if (vars['--deep']) {
    if (!bg) return { ...LIGHT_HERO_TEXT_ON_DARK_SURFACE, ratio: null };
    const white = contrastRatio(bg, { r: 255, g: 255, b: 255 });
    const nearBlack = contrastRatio(bg, hslToRgb(parseTriple(vars['--primary-foreground'])!));
    return white >= 4.5 || white >= nearBlack
      ? { ...LIGHT_HERO_TEXT_ON_DARK_SURFACE, ratio: white }
      : { fg: 'hsl(var(--primary-foreground))', muted: 'hsl(var(--primary-foreground) / 0.9)', inverse: 'hsl(0 0% 100%)', ratio: nearBlack };
  }
  const light = parseTriple(vars['--primary-foreground'] ?? '');
  if (!bg || !light) return { ...LIGHT_HERO_TEXT, ratio: null };
  const lightRatio = contrastRatio(bg, hslToRgb(light));
  const dark = parseTriple(vars['--foreground'] ?? '');
  if (lightRatio >= 4.5 || !dark) return { ...LIGHT_HERO_TEXT, ratio: lightRatio };
  const darkRatio = contrastRatio(bg, hslToRgb(dark));
  return darkRatio > lightRatio ? { ...DARK_HERO_TEXT, ratio: darkRatio } : { ...LIGHT_HERO_TEXT, ratio: lightRatio };
}

/**
 * Contrast between the hero's (chosen) text and a solid hero.
 * null when the hero's style is not 'solid' (or the colour cannot be calculated).
 */
export function heroSolidContrast(tokens: DesignTokens, page: PageId = 'start'): number | null {
  return pickHeroText(resolvePageHero(tokens, page), tokens, publicThemeVars(tokens)).ratio;
}

/** Builds a complete `background` value for a resolved hero. */
function heroBackground(hero: ResolvedHero, tokens: DesignTokens, gradient: string): string {
  if (hero.style === 'solid') return heroSolidCss(hero.solidColor, tokens);

  if (hero.style === 'image') {
    const url = sanitizeImageUrl(hero.imageUrl);
    if (!url) return gradient; // fallback if the image is missing/invalid
    const { h, s } = hexToHslComponents(hero.overlayColor ?? tokens.colors.primary);
    const opacity = Math.max(0, Math.min(0.9, hero.overlayOpacity ?? 0.55));
    const overlay = `hsl(${h} ${s}% 14% / ${opacity})`;
    return `linear-gradient(${overlay}, ${overlay}), url("${url}") center / cover no-repeat`;
  }

  if (hero.style === 'contours' || hero.style === 'horizon') {
    // Light, low-opacity stroke colour derived from the primary colour.
    const { h } = hexToHslComponents(tokens.colors.primary);
    const stroke = `hsl(${h}, 30%, 85%)`;
    if (hero.style === 'contours') {
      return `url("${contoursSvg(stroke)}") right center / 900px 600px no-repeat, ${gradient}`;
    }
    // content-box: the lines stay above the room a hero leaves for the next section's edge (`roomBelow`).
    return `url("${horizonSvg(stroke)}") center bottom / 100% ${HORIZON_HEIGHT}px no-repeat content-box border-box, ${gradient}`;
  }

  return gradient;
}

const OVERLAY_OPACITY = { none: 0, light: 0.3, medium: 0.55, strong: 0.75 } as const;
export type HeroOverlayName = 'standard' | keyof typeof OVERLAY_OPACITY;

/**
 * `background` value for a block page's hero (the hero block's design fields).
 * `standard` ⇒ the standard hero via `var(--hero-bg)`. Other styles are built like
 * the theme's hero, with the standard hero's overlay colour; https images only.
 */
export function heroBlockBackground(
  tokens: DesignTokens,
  design: { background?: string; image?: string; overlay?: string },
): string {
  const style = design.background;
  if (!style || style === 'standard' || !(HERO_STYLES as readonly string[]).includes(style)) return 'var(--hero-bg)';
  const gradient = generateThemeCssVars(tokens.colors.primary)['--hero-gradient']
    ?? 'linear-gradient(135deg, hsl(140 30% 22%), hsl(140 25% 38%))';
  const overlay = design.overlay && design.overlay in OVERLAY_OPACITY
    ? OVERLAY_OPACITY[design.overlay as keyof typeof OVERLAY_OPACITY]
    : tokens.hero.overlayOpacity;
  return heroBackground(
    { show: true, style: style as HeroStyle, imageUrl: design.image, overlayColor: tokens.hero.overlayColor, overlayOpacity: overlay, solidColor: tokens.hero.solidColor },
    tokens,
    gradient,
  );
}

/**
 * Text colours for a block page's hero. `standard` follows the standard hero's variables
 * (`--hero-fg`, …); other styles are chosen as for the theme's hero with the same background.
 */
export function heroBlockText(tokens: DesignTokens, design: { background?: string }): HeroText {
  const style = design.background;
  if (!style || style === 'standard' || !(HERO_STYLES as readonly string[]).includes(style)) {
    return { fg: 'var(--hero-fg)', muted: 'var(--hero-fg-muted)', inverse: 'var(--hero-fg-inverse)' };
  }
  const { fg, muted, inverse } = pickHeroText(
    { show: true, style: style as HeroStyle, solidColor: tokens.hero.solidColor }, tokens, publicThemeVars(tokens),
  );
  return { fg, muted, inverse };
}

/**
 * Darkens `--muted-foreground`, `--primary` and `--accent` (same hue and saturation, lower
 * lightness) until text in them reaches 4.5:1 against the theme's light backgrounds (and white text on primary/accent).
 */
function applyAutoContrast(vars: Record<string, string>): void {
  // Dark page background: darkening the text makes it worse, so the colours are left as they are.
  const bg = parseTriple(vars['--background'] ?? '');
  if (bg && bg.l < 50) return;
  const white = '0 0% 100%';
  const surfaces = [vars['--background'], vars['--section-bg'], white, vars['--secondary'], vars['--muted']]
    .filter((v): v is string => typeof v === 'string');
  vars['--muted-foreground'] = darkenToContrast(vars['--muted-foreground'], surfaces);
  vars['--primary'] = darkenToContrast(vars['--primary'], [...surfaces, vars['--primary-foreground']]);
  vars['--secondary-foreground'] = vars['--primary'];
  vars['--accent'] = darkenToContrast(vars['--accent'], [...surfaces, vars['--accent-foreground']]);
  vars['--ring'] = vars['--accent'];
}

/**
 * What a dark surface changes, laid over the light variables wherever `data-surface="dark"`
 * is set. Empty for a light theme. Own surface colours apply only if they are dark enough for light text.
 */
export function darkSurfaceVars(t: DesignTokens): Record<string, string> {
  if (t.colors.surface !== 'dark') return {};
  const vars = generateDarkSurfaceVars(t.colors.primary, t.colors.accent);
  const texts = ['--foreground', '--muted-foreground', '--primary', '--accent', '--destructive'].map((k) => vars[k]);
  const own = (hex: string | undefined, key: string) => {
    const bg = hex ? parseHex(hex) : null;
    if (bg && texts.every((c) => contrastRatio(hslToRgb(parseTriple(c)!), bg) >= 4.5)) vars[key] = hexToTriple(hex!);
  };
  own(t.colors.background, '--background');
  own(t.colors.sectionBg, '--section-bg');
  vars['--success-text'] = successText([vars['--background'], vars['--section-bg'], vars['--card'], vars['--muted']], true);

  if (t.shape.shadow !== 'none') {
    const strong = t.shape.shadow === 'medium';
    vars['--card-shadow'] = `0 1px 3px hsl(0 0% 0% / ${strong ? 0.5 : 0.35}), 0 4px 16px hsl(0 0% 0% / ${strong ? 0.4 : 0.25})`;
    vars['--card-shadow-hover'] = `0 4px 8px hsl(0 0% 0% / ${strong ? 0.55 : 0.4}), 0 12px 32px hsl(0 0% 0% / ${strong ? 0.5 : 0.35})`;
  }

  const setHeroText = (suffix: string, page: PageId) => {
    const { fg, muted, inverse } = pickHeroText(resolvePageHero(t, page), t, vars);
    vars[`--hero-fg${suffix}`] = fg;
    vars[`--hero-fg-muted${suffix}`] = muted;
    vars[`--hero-fg-inverse${suffix}`] = inverse;
  };
  setHeroText('', 'start');
  (['tjanster', 'blogg', 'kurser', 'om', 'gemenskap', 'kontakt'] as const).forEach((p) => setHeroText(`-${p}`, p));

  // `light`, `muted` and `accent` follow the variables above. The primary-coloured headers use the
  // deep shade, otherwise they would become a light strip.
  if (t.header.style === 'dark' || t.header.style === 'transparent') {
    vars['--header-bg'] = 'hsl(var(--deep))';
    vars['--header-fg'] = 'hsl(0 0% 100%)';
    vars['--header-fg-muted'] = 'hsl(0 0% 100% / 0.8)';
  } else if (t.header.style === 'accent') {
    vars['--header-fg-muted'] = 'hsl(var(--accent-foreground) / 0.9)';
  }
  return vars;
}

/** The variables visitors see: the light set with any dark surface on top. */
export function publicThemeVars(t: DesignTokens): Record<string, string> {
  return { ...tokensToCssVars(t), ...darkSurfaceVars(t) };
}

/**
 * Builds the complete CSS variable set from the design tokens.
 *
 * shadcn variables (`--background`, `--primary`, …) are HSL triplets WITHOUT hsl().
 * Other variables (`--hero-bg`, `--font-heading`, …) are complete CSS values.
 */
export function tokensToCssVars(t: DesignTokens): Record<string, string> {
  // With a dark surface this light set is only seen in admin and /app. Its colours are picked for
  // dark, so own surface colours are left out and the contrast is always ensured.
  const forDark = t.colors.surface === 'dark';

  // 1. Base palette from the primary colour (existing logic).
  const vars: Record<string, string> = { ...generateThemeCssVars(t.colors.primary) };

  // 2. Explicit colour overrides.
  if (t.colors.accent) {
    const triple = hexToTriple(t.colors.accent);
    vars['--accent'] = triple;
    vars['--ring'] = triple;
  }
  if (t.colors.background && !forDark) {
    vars['--background'] = hexToTriple(t.colors.background);
  }
  if (t.colors.sectionBg && !forDark) {
    vars['--section-bg'] = hexToTriple(t.colors.sectionBg);
  }

  // 2b. Accessible contrast (optional): darken the colours, keep the hue.
  if (t.autoContrast || forDark) applyAutoContrast(vars);

  // 2c. Success as text: always readable on the theme's surfaces (nobody picks this colour).
  vars['--success-text'] = successText([vars['--background'], vars['--section-bg'], '0 0% 100%', vars['--muted']]);

  // 2d. The border of fields, against the surfaces the theme ended up with.
  vars['--input'] = fieldBorder(vars['--border'], [vars['--background'], vars['--section-bg'], '0 0% 100%']);

  // 3. Typography.
  vars['--font-heading'] = FONT_DEFS[t.typography.headingFont]?.stack ?? FONT_DEFS['istok-web'].stack;
  vars['--font-body'] = FONT_DEFS[t.typography.bodyFont]?.stack ?? FONT_DEFS['istok-web'].stack;
  vars['--base-font-size'] = `${t.typography.baseSize}px`;
  vars['--heading-weight'] = String(t.typography.headingWeight);
  vars['--heading-tracking'] = TRACKING_MAP[t.typography.headingTracking];

  // 4. Shape.
  vars['--radius'] = `${t.shape.radius}px`;
  vars['--btn-radius'] = BTN_RADIUS_MAP[t.shape.buttonStyle];
  const shadow = shadowVars(t.shape.shadow);
  vars['--card-shadow'] = shadow.base;
  vars['--card-shadow-hover'] = shadow.hover;

  // 5. Layout.
  vars['--section-py'] = SECTION_PY_MAP[t.layout.sectionSpacing];
  vars['--content-max-w'] = CONTENT_WIDTH_MAP[t.layout.contentWidth];

  // 6. Hero — always a complete --hero-bg (the start page) plus one per other page.
  //    Per-page heroes inherit the standard hero (`t.hero`) via resolvePageHero.
  const gradient = vars['--hero-gradient'] ?? 'linear-gradient(135deg, hsl(140 30% 22%), hsl(140 25% 38%))';
  vars['--hero-bg'] = heroBackground(resolvePageHero(t, 'start'), t, gradient);
  vars['--hero-bg-tjanster'] = heroBackground(resolvePageHero(t, 'tjanster'), t, gradient);
  vars['--hero-bg-blogg'] = heroBackground(resolvePageHero(t, 'blogg'), t, gradient);
  vars['--hero-bg-kurser'] = heroBackground(resolvePageHero(t, 'kurser'), t, gradient);
  vars['--hero-bg-om'] = heroBackground(resolvePageHero(t, 'om'), t, gradient);
  vars['--hero-bg-gemenskap'] = heroBackground(resolvePageHero(t, 'gemenskap'), t, gradient);
  vars['--hero-bg-kontakt'] = heroBackground(resolvePageHero(t, 'kontakt'), t, gradient);

  // 6b. The hero's text colour based on the background (complete CSS values), one set per page.
  const setHeroText = (suffix: string, page: PageId) => {
    const { fg, muted, inverse } = pickHeroText(resolvePageHero(t, page), t, vars);
    vars[`--hero-fg${suffix}`] = fg;
    vars[`--hero-fg-muted${suffix}`] = muted;
    vars[`--hero-fg-inverse${suffix}`] = inverse;
  };
  setHeroText('', 'start');
  (['tjanster', 'blogg', 'kurser', 'om', 'gemenskap', 'kontakt'] as const).forEach((p) => setHeroText(`-${p}`, p));

  // 7. Header — the "solid" look. Navbar handles the transparent mode's top state
  //    (transparent background over the hero) via scroll; the text is kept light in both cases.
  const hs = t.header.style;
  if (hs === 'accent') {
    vars['--header-bg'] = 'hsl(var(--accent))';
    vars['--header-fg'] = 'hsl(var(--accent-foreground))';
    vars['--header-fg-muted'] = `hsl(var(--accent-foreground) / ${readableAlpha(vars['--accent-foreground'], vars['--accent'], t.autoContrast || forDark ? 0.9 : 0.78)})`;
    vars['--header-border'] = 'transparent';
  } else if (hs === 'dark' || hs === 'transparent') {
    vars['--header-bg'] = 'hsl(var(--primary))';
    vars['--header-fg'] = 'hsl(var(--primary-foreground))';
    vars['--header-fg-muted'] = `hsl(var(--primary-foreground) / ${readableAlpha(vars['--primary-foreground'], vars['--primary'], t.autoContrast || forDark ? 0.9 : 0.72)})`;
    vars['--header-border'] = 'transparent';
  } else {
    vars['--header-bg'] = hs === 'muted' ? 'hsl(var(--section-bg) / 0.97)' : 'hsl(var(--card) / 0.95)';
    vars['--header-fg'] = 'hsl(var(--foreground))';
    vars['--header-fg-muted'] = 'hsl(var(--muted-foreground))';
    vars['--header-border'] = 'hsl(var(--border))';
  }

  return vars;
}

function isFontId(v: unknown): v is FontId {
  return typeof v === 'string' && v in FONT_DEFS;
}

/** Merges an unknown/partial object with defaults, field by field, with type guards. */
function coerce(raw: Partial<DesignTokens> | null | undefined): DesignTokens {
  const d = DEFAULT_TOKENS;
  const r = raw ?? {};
  const sectionDefaults = parseSectionDefaults(r.sectionDefaults);
  const blockDefaults = parseBlockDefaults(r.blockDefaults);
  const colors: Partial<DesignTokens['colors']> = r.colors ?? {};
  const typ: Partial<DesignTokens['typography']> = r.typography ?? {};
  const shape: Partial<DesignTokens['shape']> = r.shape ?? {};
  const layout: Partial<DesignTokens['layout']> = r.layout ?? {};
  const hero: Partial<DesignTokens['hero']> = r.hero ?? {};

  const clampRadius = (n: unknown) =>
    typeof n === 'number' && isFinite(n) ? Math.max(0, Math.min(24, Math.round(n))) : d.shape.radius;
  const oneOf = <T,>(v: unknown, allowed: readonly T[], fallback: T): T =>
    (allowed as readonly unknown[]).includes(v) ? (v as T) : fallback;
  // Like oneOf but unknown value ⇒ undefined (for per-page inheritance instead of fallback).
  const oneOfOrUndef = <T,>(v: unknown, allowed: readonly T[]): T | undefined =>
    (allowed as readonly unknown[]).includes(v) ? (v as T) : undefined;

  let pageHeroes: DesignTokens['pageHeroes'];
  if (r.pageHeroes && typeof r.pageHeroes === 'object') {
    const src = r.pageHeroes as Record<string, unknown>;
    const out: Partial<Record<PageId, PageHero>> = {};
    for (const page of PAGE_IDS) {
      const p = src[page];
      if (p && typeof p === 'object') {
        const po = p as Record<string, unknown>;
        out[page] = {
          show: typeof po.show === 'boolean' ? po.show : undefined,
          style: oneOfOrUndef(po.style, HERO_STYLES),
          imageUrl: typeof po.imageUrl === 'string' ? po.imageUrl : undefined,
          overlayColor: typeof po.overlayColor === 'string' ? po.overlayColor : undefined,
          overlayOpacity: typeof po.overlayOpacity === 'number' ? po.overlayOpacity : undefined,
          ...(po.solidColor !== undefined ? { solidColor: parseHeroSolidColor(po.solidColor) } : {}),
        };
      }
    }
    if (Object.keys(out).length) pageHeroes = out;
  }

  return {
    v: 1,
    preset: typeof r.preset === 'string' ? r.preset : undefined,
    colors: {
      primary: typeof colors.primary === 'string' ? colors.primary : d.colors.primary,
      accent: typeof colors.accent === 'string' ? colors.accent : undefined,
      background: typeof colors.background === 'string' ? colors.background : undefined,
      sectionBg: typeof colors.sectionBg === 'string' ? colors.sectionBg : undefined,
      ...(colors.surface === 'dark' ? { surface: 'dark' as const } : {}),
    },
    typography: {
      headingFont: isFontId(typ.headingFont) ? typ.headingFont : d.typography.headingFont,
      bodyFont: isFontId(typ.bodyFont) ? typ.bodyFont : d.typography.bodyFont,
      baseSize: oneOf(typ.baseSize, [15, 16, 17, 18] as const, d.typography.baseSize),
      headingWeight: oneOf(typ.headingWeight, [400, 500, 600, 700] as const, d.typography.headingWeight),
      headingTracking: oneOf(typ.headingTracking, ['tight', 'normal', 'wide'] as const, d.typography.headingTracking),
    },
    shape: {
      radius: clampRadius(shape.radius),
      shadow: oneOf(shape.shadow, ['none', 'soft', 'medium'] as const, d.shape.shadow),
      buttonStyle: oneOf(shape.buttonStyle, ['square', 'rounded', 'pill'] as const, d.shape.buttonStyle),
    },
    layout: {
      sectionSpacing: oneOf(layout.sectionSpacing, ['compact', 'normal', 'airy'] as const, d.layout.sectionSpacing),
      contentWidth: oneOf(layout.contentWidth, ['narrow', 'normal', 'wide'] as const, d.layout.contentWidth),
    },
    hero: {
      style: oneOf(hero.style, HERO_STYLES, d.hero.style),
      imageUrl: typeof hero.imageUrl === 'string' ? hero.imageUrl : undefined,
      overlayColor: typeof hero.overlayColor === 'string' ? hero.overlayColor : undefined,
      overlayOpacity: typeof hero.overlayOpacity === 'number' ? hero.overlayOpacity : undefined,
      ...(hero.solidColor !== undefined ? { solidColor: parseHeroSolidColor(hero.solidColor) } : {}),
    },
    header: (() => {
      const h = (r.header ?? {}) as Record<string, unknown>;
      const layout = oneOfOrUndef(h.layout, HEADER_LAYOUTS);
      const linkStyle = oneOfOrUndef(h.linkStyle, HEADER_LINK_STYLES);
      return {
        style: oneOf(h.style, HEADER_STYLE_IDS, d.header.style),
        ...(layout ? { layout } : {}),
        ...(linkStyle ? { linkStyle } : {}),
      };
    })(),
    ...(pageHeroes ? { pageHeroes } : {}),
    ...(oneOfOrUndef(r.motion, MOTION_LEVELS) ? { motion: oneOfOrUndef(r.motion, MOTION_LEVELS) } : {}),
    ...(r.autoContrast === true ? { autoContrast: true } : {}),
    ...(sectionDefaults ? { sectionDefaults } : {}),
    ...(blockDefaults ? { blockDefaults } : {}),
  };
}

/**
 * The only entry point for reading tokens from storage.
 * Broken JSON, unknown version or missing value ⇒ DEFAULT_TOKENS (never crashes).
 *
 * @param raw   Raw JSON string value from `design_tokens` (or null).
 * @param legacyPrimary  Fallback primary colour from the old `primary_color` key.
 */
export function parseDesignTokens(raw: string | null | undefined, legacyPrimary?: string | null): DesignTokens {
  if (!raw) {
    // No new key — build from defaults + any legacy primary_color.
    if (legacyPrimary) {
      return coerce({ colors: { primary: legacyPrimary } });
    }
    return DEFAULT_TOKENS;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) {
      return legacyPrimary ? coerce({ colors: { primary: legacyPrimary } }) : DEFAULT_TOKENS;
    }
    return coerce(parsed as Partial<DesignTokens>);
  } catch {
    return legacyPrimary ? coerce({ colors: { primary: legacyPrimary } }) : DEFAULT_TOKENS;
  }
}
