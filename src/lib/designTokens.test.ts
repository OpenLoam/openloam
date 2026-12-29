import { describe, it, expect } from 'vitest';
import {
  DEFAULT_TOKENS,
  heroBlockBackground,
  parseDesignTokens,
  tokensToCssVars,
  resolvePageHero,
  heroSolidContrast,
  heroBlockText,
  parseHeroSolidColor,
  sanitizeHeroSolidColor,
  type DesignTokens,
} from './designTokens';
import { generateThemeCssVars } from './theme';

const TRIPLE_RE = /^\d+ \d+% \d+%$/;

describe('parseDesignTokens', () => {
  it('returns defaults when the value is missing', () => {
    expect(parseDesignTokens(null)).toEqual(DEFAULT_TOKENS);
    expect(parseDesignTokens(undefined)).toEqual(DEFAULT_TOKENS);
  });

  it('builds from legacy primary_color when the new key is missing', () => {
    const t = parseDesignTokens(null, '#112233');
    expect(t.colors.primary).toBe('#112233');
    expect(t.typography).toEqual(DEFAULT_TOKENS.typography);
  });

  it('falls back to defaults on broken JSON', () => {
    expect(parseDesignTokens('{ not json')).toEqual(DEFAULT_TOKENS);
  });

  it('falls back on unknown version', () => {
    expect(parseDesignTokens(JSON.stringify({ v: 99, colors: { primary: '#000' } }))).toEqual(DEFAULT_TOKENS);
  });

  it('reads valid tokens and clamps the radius', () => {
    const raw = JSON.stringify({ v: 1, colors: { primary: '#2C4238' }, shape: { radius: 999 } });
    const t = parseDesignTokens(raw);
    expect(t.colors.primary).toBe('#2C4238');
    expect(t.shape.radius).toBe(24);
  });

  it('ignores an unknown font id and uses the default', () => {
    const raw = JSON.stringify({ v: 1, colors: { primary: '#2C4238' }, typography: { headingFont: 'comic-sans' } });
    const t = parseDesignTokens(raw);
    expect(t.typography.headingFont).toBe('istok-web');
  });
});

describe('tokensToCssVars', () => {
  it('gives the same palette as generateThemeCssVars for defaults', () => {
    const base = generateThemeCssVars(DEFAULT_TOKENS.colors.primary);
    const vars = tokensToCssVars(DEFAULT_TOKENS);
    for (const key of Object.keys(base)) {
      expect(vars[key]).toBe(base[key]);
    }
  });

  it('keeps shadcn variables in triplet format', () => {
    const vars = tokensToCssVars(DEFAULT_TOKENS);
    for (const key of ['--primary', '--accent', '--background', '--section-bg', '--ring', '--border']) {
      expect(vars[key]).toMatch(TRIPLE_RE);
    }
  });

  it('an explicit accent override takes effect', () => {
    const t: DesignTokens = { ...DEFAULT_TOKENS, colors: { primary: '#3d664b', accent: '#ff0000' } };
    const vars = tokensToCssVars(t);
    expect(vars['--accent']).toBe('0 100% 50%');
    expect(vars['--ring']).toBe('0 100% 50%');
  });

  it('sets typography and shape variables', () => {
    const t: DesignTokens = {
      ...DEFAULT_TOKENS,
      typography: { headingFont: 'karla', bodyFont: 'lora', baseSize: 18, headingWeight: 600, headingTracking: 'wide' },
      shape: { radius: 4, shadow: 'none', buttonStyle: 'pill' },
    };
    const vars = tokensToCssVars(t);
    expect(vars['--font-heading']).toContain('Karla');
    expect(vars['--font-body']).toContain('Lora');
    expect(vars['--base-font-size']).toBe('18px');
    expect(vars['--heading-weight']).toBe('600');
    expect(vars['--heading-tracking']).toBe('0.02em');
    expect(vars['--radius']).toBe('4px');
    expect(vars['--btn-radius']).toBe('999px');
    expect(vars['--card-shadow']).toBe('none');
  });

  it('always builds a --hero-bg', () => {
    expect(tokensToCssVars(DEFAULT_TOKENS)['--hero-bg']).toContain('linear-gradient');
  });

  it('sets light header as the default', () => {
    const vars = tokensToCssVars(DEFAULT_TOKENS);
    expect(vars['--header-bg']).toContain('var(--card)');
    expect(vars['--header-fg']).toBe('hsl(var(--foreground))');
    expect(vars['--header-border']).toBe('hsl(var(--border))');
  });

  it('dark and transparent header use primary color + light text', () => {
    for (const style of ['dark', 'transparent'] as const) {
      const vars = tokensToCssVars({ ...DEFAULT_TOKENS, header: { style } });
      expect(vars['--header-bg']).toBe('hsl(var(--primary))');
      expect(vars['--header-fg']).toBe('hsl(var(--primary-foreground))');
      expect(vars['--header-border']).toBe('transparent');
    }
  });

  it('accent header uses the accent color, muted the section background', () => {
    const accent = tokensToCssVars({ ...DEFAULT_TOKENS, header: { style: 'accent' } });
    expect(accent['--header-bg']).toBe('hsl(var(--accent))');
    expect(accent['--header-fg']).toBe('hsl(var(--accent-foreground))');
    const muted = tokensToCssVars({ ...DEFAULT_TOKENS, header: { style: 'muted' } });
    expect(muted['--header-bg']).toContain('--section-bg');
    expect(muted['--header-fg']).toBe('hsl(var(--foreground))');
  });

  it('keeps valid layout and link style, drops unknown ones', () => {
    const ok = parseDesignTokens(JSON.stringify({ v: 1, colors: { primary: '#2C4238' }, header: { style: 'dark', layout: 'logoCenter', linkStyle: 'pill' } }));
    expect(ok.header).toEqual({ style: 'dark', layout: 'logoCenter', linkStyle: 'pill' });
    const bad = parseDesignTokens(JSON.stringify({ v: 1, colors: { primary: '#2C4238' }, header: { style: 'dark', layout: 'diagonal', linkStyle: 1 } }));
    expect(bad.header).toEqual({ style: 'dark' });
  });

  it('coerces an unknown header mode to light', () => {
    const t = parseDesignTokens(JSON.stringify({ v: 1, colors: { primary: '#2C4238' }, header: { style: 'neon' } }));
    expect(t.header.style).toBe('light');
  });

  it('puts SVG patterns in hero-bg for contours/horizon', () => {
    const contours = tokensToCssVars({ ...DEFAULT_TOKENS, hero: { style: 'contours' } });
    expect(contours['--hero-bg']).toContain('data:image/svg+xml');
    const horizon = tokensToCssVars({ ...DEFAULT_TOKENS, hero: { style: 'horizon' } });
    expect(horizon['--hero-bg']).toContain('data:image/svg+xml');
    // As wide as the hero, in a low band at the bottom
    expect(horizon['--hero-bg']).toContain('center bottom / 100% 40px no-repeat content-box');
  });

  it('embeds a valid https image with overlay', () => {
    const vars = tokensToCssVars({
      ...DEFAULT_TOKENS,
      hero: { style: 'image', imageUrl: 'https://example.com/a.jpg', overlayOpacity: 0.4 },
    });
    expect(vars['--hero-bg']).toContain('url("https://example.com/a.jpg")');
  });

  it('refuses non-https / dangerous hero image URLs and falls back to gradient', () => {
    for (const url of ['javascript:alert(1)', 'http://x.com/a.jpg', 'https://x.com/a.jpg"); background:red']) {
      const vars = tokensToCssVars({ ...DEFAULT_TOKENS, hero: { style: 'image', imageUrl: url } });
      expect(vars['--hero-bg']).not.toContain(url);
      expect(vars['--hero-bg']).toContain('linear-gradient');
    }
  });
});

describe('per-page heroes', () => {
  it('a page without override inherits the default hero completely', () => {
    const t: DesignTokens = { ...DEFAULT_TOKENS, hero: { style: 'contours' } };
    expect(resolvePageHero(t, 'blogg').style).toBe('contours');
    expect(resolvePageHero(t, 'blogg').style).toBe(resolvePageHero(t, 'start').style);
  });

  it('show follows the per-page default (all on by default)', () => {
    expect(resolvePageHero(DEFAULT_TOKENS, 'tjanster').show).toBe(true);
    expect(resolvePageHero(DEFAULT_TOKENS, 'om').show).toBe(true);
  });

  it('per-page show=false turns the hero off', () => {
    const t = { ...DEFAULT_TOKENS, pageHeroes: { om: { show: false } } };
    expect(resolvePageHero(t, 'om').show).toBe(false);
  });

  it('a per-page override takes effect only on that page', () => {
    const t: DesignTokens = {
      ...DEFAULT_TOKENS,
      hero: { style: 'gradient' },
      pageHeroes: { blogg: { style: 'image', imageUrl: 'https://example.com/b.jpg' } },
    };
    expect(resolvePageHero(t, 'blogg').style).toBe('image');
    expect(resolvePageHero(t, 'tjanster').style).toBe('gradient');
    const vars = tokensToCssVars(t);
    expect(vars['--hero-bg-blogg']).toContain('https://example.com/b.jpg');
    expect(vars['--hero-bg-tjanster']).not.toContain('example.com');
    expect(vars['--hero-bg-tjanster']).toContain('linear-gradient');
  });

  it('emits one --hero-bg variable per page', () => {
    const vars = tokensToCssVars(DEFAULT_TOKENS);
    for (const key of ['--hero-bg', '--hero-bg-tjanster', '--hero-bg-blogg', '--hero-bg-kurser', '--hero-bg-om', '--hero-bg-gemenskap', '--hero-bg-kontakt']) {
      expect(vars[key]).toBeTruthy();
    }
  });

  it('unknown per-page style ⇒ inherit (not crash)', () => {
    const t = parseDesignTokens(JSON.stringify({
      v: 1, colors: { primary: '#2C4238' }, hero: { style: 'horizon' },
      pageHeroes: { kurser: { style: 'neon' } },
    }));
    expect(resolvePageHero(t, 'kurser').style).toBe('horizon');
  });

  it('sanitizes a dangerous per-page image URL and falls back to gradient', () => {
    const t: DesignTokens = {
      ...DEFAULT_TOKENS,
      pageHeroes: { kurser: { style: 'image', imageUrl: 'javascript:alert(1)' } },
    };
    const bg = tokensToCssVars(t)['--hero-bg-kurser'];
    expect(bg).toContain('linear-gradient');
    expect(bg).not.toContain('javascript:');
  });

  it('keeps pageHeroes through the parse round trip', () => {
    const raw = JSON.stringify({ v: 1, colors: { primary: '#2C4238' }, pageHeroes: { om: { show: true } } });
    expect(resolvePageHero(parseDesignTokens(raw), 'om').show).toBe(true);
  });

  describe('heroBlockBackground (heroblockets design)', () => {
    it('default and unknown value use the default hero', () => {
      expect(heroBlockBackground(DEFAULT_TOKENS, { background: 'standard' })).toBe('var(--hero-bg)');
      expect(heroBlockBackground(DEFAULT_TOKENS, { background: 'neon' })).toBe('var(--hero-bg)');
      expect(heroBlockBackground(DEFAULT_TOKENS, {})).toBe('var(--hero-bg)');
    });
    it('pattern and image are built as the theme\'s hero', () => {
      expect(heroBlockBackground(DEFAULT_TOKENS, { background: 'contours' })).toContain('data:image/svg+xml');
      const img = heroBlockBackground(DEFAULT_TOKENS, { background: 'image', image: 'https://x.se/a.jpg', overlay: 'strong' });
      expect(img).toContain('url("https://x.se/a.jpg")');
      expect(img).toContain('/ 0.75)');
    });
    it('an image that is not https falls back to gradient', () => {
      const v = heroBlockBackground(DEFAULT_TOKENS, { background: 'image', image: 'http://x.se/a.jpg' });
      expect(v).not.toContain('url(');
      expect(v).toContain('linear-gradient');
    });
  });
});

describe('hero style Enfärgad (solid)', () => {
  const withHero = (hero: unknown) => parseDesignTokens(JSON.stringify({ v: 1, colors: { primary: '#3d664b' }, hero }));

  it('the parser accepts solid with a theme color or a free color', () => {
    expect(withHero({ style: 'solid', solidColor: 'dark' }).hero).toMatchObject({ style: 'solid', solidColor: 'dark' });
    expect(withHero({ style: 'solid', solidColor: { custom: '#AABBCC' } }).hero.solidColor).toEqual({ custom: '#aabbcc' });
  });

  it('invalid color falls back to primary', () => {
    expect(withHero({ style: 'solid', solidColor: { custom: 'rosa' } }).hero.solidColor).toBe('primary');
    expect(withHero({ style: 'solid', solidColor: { custom: '#12345' } }).hero.solidColor).toBe('primary');
    expect(withHero({ style: 'solid', solidColor: 'neon' }).hero.solidColor).toBe('primary');
    expect(parseHeroSolidColor(42)).toBe('primary');
  });

  it('an omitted field gives no solidColor (v is not raised)', () => {
    expect(withHero({ style: 'gradient' }).hero).not.toHaveProperty('solidColor');
  });

  it('builds CSS for theme colors in the right format (hsl(var(--x)))', () => {
    const css = (solidColor: unknown) =>
      tokensToCssVars({ ...DEFAULT_TOKENS, hero: { style: 'solid', solidColor: solidColor as never } })['--hero-bg'];
    expect(css(undefined)).toBe('hsl(var(--primary))');
    expect(css('muted')).toBe('hsl(var(--section-bg))');
    expect(css('background')).toBe('hsl(var(--background))');
    expect(css('dark')).toMatch(/^hsl\(\d+ \d+% 16%\)$/);
    expect(css({ custom: '#112233' })).toBe('#112233');
  });

  it('the per-page variables and the inheritance follow solid', () => {
    const t: DesignTokens = {
      ...DEFAULT_TOKENS,
      hero: { style: 'solid', solidColor: 'dark' },
      pageHeroes: { blogg: { style: 'gradient' }, kurser: { solidColor: { custom: '#102030' } } },
    };
    const vars = tokensToCssVars(t);
    expect(vars['--hero-bg-tjanster']).toBe(vars['--hero-bg']);
    expect(vars['--hero-bg-blogg']).toContain('linear-gradient');
    expect(vars['--hero-bg-kurser']).toBe('#102030');
    expect(resolvePageHero(t, 'om').solidColor).toBe('dark');
  });

  it('hero block: default is carried along, other styles are drawn by the theme', () => {
    const t: DesignTokens = { ...DEFAULT_TOKENS, hero: { style: 'solid', solidColor: { custom: '#102030' } } };
    expect(heroBlockBackground(t, { background: 'standard' })).toBe('var(--hero-bg)');
    expect(heroBlockBackground(t, { background: 'gradient' })).toContain('linear-gradient');
  });

  it('contrast warning: a dark color passes white text, a light one does not', () => {
    const at = (c: unknown): DesignTokens => ({ ...DEFAULT_TOKENS, hero: { style: 'solid', solidColor: c as never } });
    expect(heroSolidContrast(at({ custom: '#102030' }))).toBeGreaterThanOrEqual(4.5);
    // Light colors get dark text, so the contrast is calculated against it and meets the requirement
    expect(heroSolidContrast(at({ custom: '#ffee88' }))).toBeGreaterThanOrEqual(4.5);
    expect(heroSolidContrast(at('background'))).toBeGreaterThanOrEqual(4.5);
    // A mid-tone where neither light nor dark text reaches 4.5:1 still warns
    expect(heroSolidContrast(at({ custom: '#808080' }))).toBeLessThan(4.5);
    expect(heroSolidContrast(DEFAULT_TOKENS)).toBeNull();
  });

  it('--hero-fg: light text by default, dark on a light solid hero', () => {
    const at = (hero: DesignTokens['hero'], pageHeroes?: DesignTokens['pageHeroes']): DesignTokens => ({ ...DEFAULT_TOKENS, hero, pageHeroes });
    const light = 'hsl(var(--primary-foreground))';
    const dark = 'hsl(var(--foreground))';
    expect(tokensToCssVars(DEFAULT_TOKENS)['--hero-fg']).toBe(light);
    expect(tokensToCssVars(at({ style: 'solid', solidColor: 'primary' }))['--hero-fg']).toBe(light);
    expect(tokensToCssVars(at({ style: 'solid', solidColor: 'dark' }))['--hero-fg']).toBe(light);
    expect(tokensToCssVars(at({ style: 'solid', solidColor: 'muted' }))['--hero-fg']).toBe(dark);
    expect(tokensToCssVars(at({ style: 'solid', solidColor: 'background' }))['--hero-fg']).toBe(dark);
    expect(tokensToCssVars(at({ style: 'solid', solidColor: { custom: '#ffee88' } }))['--hero-fg-muted']).toContain('--foreground');
    // Gradient, pattern and image with overlay keep light text
    for (const style of ['gradient', 'contours', 'horizon'] as const) {
      expect(tokensToCssVars(at({ style }))['--hero-fg']).toBe(light);
    }
    expect(tokensToCssVars(at({ style: 'image', imageUrl: 'https://x.se/a.jpg' }))['--hero-fg']).toBe(light);
  });

  it('mid-tone: the best text color is chosen, but no chosen colors are silently changed', () => {
    const base = tokensToCssVars(DEFAULT_TOKENS);
    const mid = tokensToCssVars({ ...DEFAULT_TOKENS, hero: { style: 'solid', solidColor: { custom: '#808080' } } });
    for (const key of ['--primary', '--primary-foreground', '--foreground', '--background', '--accent', '--muted-foreground']) {
      expect(mid[key]).toBe(base[key]);
    }
    expect(mid['--hero-bg']).toBe('#808080');
  });

  it('--hero-fg per page follows the page\'s own hero', () => {
    const t: DesignTokens = {
      ...DEFAULT_TOKENS,
      hero: { style: 'gradient' },
      pageHeroes: { kurser: { style: 'solid', solidColor: 'background' } },
    };
    const vars = tokensToCssVars(t);
    expect(vars['--hero-fg-kurser']).toBe('hsl(var(--foreground))');
    expect(vars['--hero-fg-blogg']).toBe('hsl(var(--primary-foreground))');
    expect(vars['--hero-fg-inverse-kurser']).toBe('hsl(var(--background))');
  });

  it('hero block: text color follows the background choice', () => {
    const t: DesignTokens = { ...DEFAULT_TOKENS, hero: { style: 'solid', solidColor: 'background' } };
    expect(heroBlockText(t, { background: 'standard' }).fg).toBe('var(--hero-fg)');
    expect(heroBlockText(t, { background: 'solid' }).fg).toBe('hsl(var(--foreground))');
    expect(heroBlockText(t, { background: 'image' }).fg).toBe('hsl(var(--primary-foreground))');
    expect(heroBlockText(t, { background: 'gradient' }).fg).toBe('hsl(var(--primary-foreground))');
  });

  it('half-typed hex: no contrast calculation and saving sanitizes to primary', () => {
    const half: DesignTokens = { ...DEFAULT_TOKENS, hero: { style: 'solid', solidColor: { custom: '#xyz' } } };
    expect(heroSolidContrast(half)).toBeNull();
    expect(sanitizeHeroSolidColor(half.hero).solidColor).toBe('primary');
    // The mode is not switched while typing: the raw value remains in the form.
    expect(half.hero.solidColor).toEqual({ custom: '#xyz' });
    expect(sanitizeHeroSolidColor({ style: 'solid', solidColor: { custom: '#AABBCC' } }).solidColor).toEqual({ custom: '#aabbcc' });
  });
});
