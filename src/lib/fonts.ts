import type { FontId } from './designTokens';

export type FontKind = 'sans' | 'serif' | 'display' | 'handwriting' | 'mono';

/** Categories in display order (Google Fonts' five groups). */
export const FONT_KINDS: readonly FontKind[] = ['serif', 'sans', 'display', 'handwriting', 'mono'];

export type FontDef = {
  id: FontId;
  label: string;
  stack: string;
  kind: FontKind;
  /** Loads the font's weight CSS dynamically (code-split by Vite, self-hosted = GDPR-friendly). */
  load: () => Promise<unknown>;
};

/**
 * Curated font registry. All fonts are self-hosted via @fontsource
 * (served from our own domain, not the Google Fonts CDN).
 *
 * `load` is imported dynamically so that only the chosen fonts are fetched at runtime.
 * All fonts load only the latin + latin-ext subsets (Swedish/English plus Polish, Czech,
 * Turkish etc.), including the Japanese Zen fonts: Japanese text falls back to the fallback font.
 * Weights 400 + 700 are loaded where the package has both; Abril Fatface, Bebas Neue and Pacifico have only 400 (the browser fakes bold).
 * Istok Web (default) is also imported statically in main.tsx.
 */
export const FONT_DEFS: Record<FontId, FontDef> = {
  'istok-web': {
    id: 'istok-web',
    label: 'Istok Web',
    stack: "'Istok Web', system-ui, sans-serif",
    kind: 'sans',
    load: () =>
    Promise.all([
      import('@fontsource/istok-web/latin-400.css'),
      import('@fontsource/istok-web/latin-700.css'),
      import('@fontsource/istok-web/latin-ext-400.css'),
      import('@fontsource/istok-web/latin-ext-700.css'),
    ]),
  },
  karla: {
    id: 'karla',
    label: 'Karla',
    stack: "'Karla', system-ui, sans-serif",
    kind: 'sans',
    load: () =>
    Promise.all([
      import('@fontsource/karla/latin-400.css'),
      import('@fontsource/karla/latin-700.css'),
      import('@fontsource/karla/latin-ext-400.css'),
      import('@fontsource/karla/latin-ext-700.css'),
    ]),
  },
  'public-sans': {
    id: 'public-sans',
    label: 'Public Sans',
    stack: "'Public Sans', system-ui, sans-serif",
    kind: 'sans',
    load: () =>
    Promise.all([
      import('@fontsource/public-sans/latin-400.css'),
      import('@fontsource/public-sans/latin-700.css'),
      import('@fontsource/public-sans/latin-ext-400.css'),
      import('@fontsource/public-sans/latin-ext-700.css'),
    ]),
  },
  'work-sans': {
    id: 'work-sans',
    label: 'Work Sans',
    stack: "'Work Sans', system-ui, sans-serif",
    kind: 'sans',
    load: () =>
    Promise.all([
      import('@fontsource/work-sans/latin-400.css'),
      import('@fontsource/work-sans/latin-700.css'),
      import('@fontsource/work-sans/latin-ext-400.css'),
      import('@fontsource/work-sans/latin-ext-700.css'),
    ]),
  },
  'josefin-sans': {
    id: 'josefin-sans',
    label: 'Josefin Sans',
    stack: "'Josefin Sans', system-ui, sans-serif",
    kind: 'sans',
    load: () =>
    Promise.all([
      import('@fontsource/josefin-sans/latin-400.css'),
      import('@fontsource/josefin-sans/latin-700.css'),
      import('@fontsource/josefin-sans/latin-ext-400.css'),
      import('@fontsource/josefin-sans/latin-ext-700.css'),
    ]),
  },
  raleway: {
    id: 'raleway',
    label: 'Raleway',
    stack: "'Raleway', system-ui, sans-serif",
    kind: 'sans',
    load: () =>
    Promise.all([
      import('@fontsource/raleway/latin-400.css'),
      import('@fontsource/raleway/latin-700.css'),
      import('@fontsource/raleway/latin-ext-400.css'),
      import('@fontsource/raleway/latin-ext-700.css'),
    ]),
  },
  'zen-kaku-gothic-new': {
    id: 'zen-kaku-gothic-new',
    label: 'Zen Kaku Gothic New',
    stack: "'Zen Kaku Gothic New', system-ui, sans-serif",
    kind: 'sans',
    load: () =>
      Promise.all([
        import('@fontsource/zen-kaku-gothic-new/latin-400.css'),
        import('@fontsource/zen-kaku-gothic-new/latin-700.css'),
        import('@fontsource/zen-kaku-gothic-new/latin-ext-400.css'),
        import('@fontsource/zen-kaku-gothic-new/latin-ext-700.css'),
      ]),
  },
  'frank-ruhl-libre': {
    id: 'frank-ruhl-libre',
    label: 'Frank Ruhl Libre',
    stack: "'Frank Ruhl Libre', Georgia, serif",
    kind: 'serif',
    load: () =>
    Promise.all([
      import('@fontsource/frank-ruhl-libre/latin-400.css'),
      import('@fontsource/frank-ruhl-libre/latin-700.css'),
      import('@fontsource/frank-ruhl-libre/latin-ext-400.css'),
      import('@fontsource/frank-ruhl-libre/latin-ext-700.css'),
    ]),
  },
  fraunces: {
    id: 'fraunces',
    label: 'Fraunces',
    stack: "'Fraunces', Georgia, serif",
    kind: 'serif',
    load: () =>
    Promise.all([
      import('@fontsource/fraunces/latin-400.css'),
      import('@fontsource/fraunces/latin-700.css'),
      import('@fontsource/fraunces/latin-ext-400.css'),
      import('@fontsource/fraunces/latin-ext-700.css'),
    ]),
  },
  'cormorant-garamond': {
    id: 'cormorant-garamond',
    label: 'Cormorant Garamond',
    stack: "'Cormorant Garamond', Georgia, serif",
    kind: 'serif',
    load: () =>
    Promise.all([
      import('@fontsource/cormorant-garamond/latin-400.css'),
      import('@fontsource/cormorant-garamond/latin-700.css'),
      import('@fontsource/cormorant-garamond/latin-ext-400.css'),
      import('@fontsource/cormorant-garamond/latin-ext-700.css'),
    ]),
  },
  lora: {
    id: 'lora',
    label: 'Lora',
    stack: "'Lora', Georgia, serif",
    kind: 'serif',
    load: () =>
    Promise.all([
      import('@fontsource/lora/latin-400.css'),
      import('@fontsource/lora/latin-700.css'),
      import('@fontsource/lora/latin-ext-400.css'),
      import('@fontsource/lora/latin-ext-700.css'),
    ]),
  },
  'zen-old-mincho': {
    id: 'zen-old-mincho',
    label: 'Zen Old Mincho',
    stack: "'Zen Old Mincho', Georgia, serif",
    kind: 'serif',
    load: () =>
      Promise.all([
        import('@fontsource/zen-old-mincho/latin-400.css'),
        import('@fontsource/zen-old-mincho/latin-700.css'),
        import('@fontsource/zen-old-mincho/latin-ext-400.css'),
        import('@fontsource/zen-old-mincho/latin-ext-700.css'),
      ]),
  },
  inter: {
    id: 'inter',
    label: 'Inter',
    stack: "'Inter', system-ui, sans-serif",
    kind: 'sans',
    load: () => Promise.all([import('@fontsource/inter/latin-400.css'), import('@fontsource/inter/latin-ext-400.css'), import('@fontsource/inter/latin-700.css'), import('@fontsource/inter/latin-ext-700.css')]),
  },
  'dm-sans': {
    id: 'dm-sans',
    label: 'DM Sans',
    stack: "'DM Sans', system-ui, sans-serif",
    kind: 'sans',
    load: () => Promise.all([import('@fontsource/dm-sans/latin-400.css'), import('@fontsource/dm-sans/latin-ext-400.css'), import('@fontsource/dm-sans/latin-700.css'), import('@fontsource/dm-sans/latin-ext-700.css')]),
  },
  'playfair-display': {
    id: 'playfair-display',
    label: 'Playfair Display',
    stack: "'Playfair Display', Georgia, serif",
    kind: 'serif',
    load: () => Promise.all([import('@fontsource/playfair-display/latin-400.css'), import('@fontsource/playfair-display/latin-ext-400.css'), import('@fontsource/playfair-display/latin-700.css'), import('@fontsource/playfair-display/latin-ext-700.css')]),
  },
  merriweather: {
    id: 'merriweather',
    label: 'Merriweather',
    stack: "'Merriweather', Georgia, serif",
    kind: 'serif',
    load: () => Promise.all([import('@fontsource/merriweather/latin-400.css'), import('@fontsource/merriweather/latin-ext-400.css'), import('@fontsource/merriweather/latin-700.css'), import('@fontsource/merriweather/latin-ext-700.css')]),
  },
  'abril-fatface': {
    id: 'abril-fatface',
    label: 'Abril Fatface',
    stack: "'Abril Fatface', Georgia, serif",
    kind: 'display',
    load: () => Promise.all([import('@fontsource/abril-fatface/latin-400.css'), import('@fontsource/abril-fatface/latin-ext-400.css')]),
  },
  'bebas-neue': {
    id: 'bebas-neue',
    label: 'Bebas Neue',
    stack: "'Bebas Neue', Impact, sans-serif",
    kind: 'display',
    load: () => Promise.all([import('@fontsource/bebas-neue/latin-400.css'), import('@fontsource/bebas-neue/latin-ext-400.css')]),
  },
  oswald: {
    id: 'oswald',
    label: 'Oswald',
    stack: "'Oswald', Impact, sans-serif",
    kind: 'display',
    load: () => Promise.all([import('@fontsource/oswald/latin-400.css'), import('@fontsource/oswald/latin-ext-400.css'), import('@fontsource/oswald/latin-700.css'), import('@fontsource/oswald/latin-ext-700.css')]),
  },
  caveat: {
    id: 'caveat',
    label: 'Caveat',
    stack: "'Caveat', cursive",
    kind: 'handwriting',
    load: () => Promise.all([import('@fontsource/caveat/latin-400.css'), import('@fontsource/caveat/latin-ext-400.css'), import('@fontsource/caveat/latin-700.css'), import('@fontsource/caveat/latin-ext-700.css')]),
  },
  pacifico: {
    id: 'pacifico',
    label: 'Pacifico',
    stack: "'Pacifico', cursive",
    kind: 'handwriting',
    load: () => Promise.all([import('@fontsource/pacifico/latin-400.css'), import('@fontsource/pacifico/latin-ext-400.css')]),
  },
  kalam: {
    id: 'kalam',
    label: 'Kalam',
    stack: "'Kalam', cursive",
    kind: 'handwriting',
    load: () => Promise.all([import('@fontsource/kalam/latin-400.css'), import('@fontsource/kalam/latin-ext-400.css'), import('@fontsource/kalam/latin-700.css'), import('@fontsource/kalam/latin-ext-700.css')]),
  },
  'jetbrains-mono': {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono',
    stack: "'JetBrains Mono', ui-monospace, monospace",
    kind: 'mono',
    load: () => Promise.all([import('@fontsource/jetbrains-mono/latin-400.css'), import('@fontsource/jetbrains-mono/latin-ext-400.css'), import('@fontsource/jetbrains-mono/latin-700.css'), import('@fontsource/jetbrains-mono/latin-ext-700.css')]),
  },
  'ibm-plex-mono': {
    id: 'ibm-plex-mono',
    label: 'IBM Plex Mono',
    stack: "'IBM Plex Mono', ui-monospace, monospace",
    kind: 'mono',
    load: () => Promise.all([import('@fontsource/ibm-plex-mono/latin-400.css'), import('@fontsource/ibm-plex-mono/latin-ext-400.css'), import('@fontsource/ibm-plex-mono/latin-700.css'), import('@fontsource/ibm-plex-mono/latin-ext-700.css')]),
  },
  'space-mono': {
    id: 'space-mono',
    label: 'Space Mono',
    stack: "'Space Mono', ui-monospace, monospace",
    kind: 'mono',
    load: () => Promise.all([import('@fontsource/space-mono/latin-400.css'), import('@fontsource/space-mono/latin-ext-400.css'), import('@fontsource/space-mono/latin-700.css'), import('@fontsource/space-mono/latin-ext-700.css')]),
  },
};

export const FONT_LIST: FontDef[] = Object.values(FONT_DEFS);

/** Loads a font's weight CSS by id. Silent no-op for an unknown id. */
export function loadFont(id: FontId): Promise<unknown> {
  return FONT_DEFS[id]?.load() ?? Promise.resolve();
}

/** Fonts in a category, in the registry's order. */
export function fontsByKind(kind: FontKind): FontDef[] {
  return FONT_LIST.filter((f) => f.kind === kind);
}

/** Ready-made font pair (heading + body text) as a quick choice in Design → Typografi. */
export type FontPair = { id: string; heading: FontId; body: FontId };

export const FONT_PAIRS: readonly FontPair[] = [
  { id: 'classic', heading: 'playfair-display', body: 'inter' },
  { id: 'modern', heading: 'dm-sans', body: 'inter' },
  { id: 'editorial', heading: 'fraunces', body: 'work-sans' },
  { id: 'warm', heading: 'lora', body: 'karla' },
  { id: 'bold', heading: 'bebas-neue', body: 'public-sans' },
  { id: 'poster', heading: 'abril-fatface', body: 'merriweather' },
  { id: 'personal', heading: 'caveat', body: 'dm-sans' },
  { id: 'technical', heading: 'jetbrains-mono', body: 'inter' },
  { id: 'friendly', heading: 'kalam', body: 'lora' },
  { id: 'refined', heading: 'cormorant-garamond', body: 'raleway' },
];
