/**
 * Central defaults for blocks: what a block that says "Standard" looks like.
 *
 * Order per property, independent of each other: the block's own choice → the theme
 * (`design_tokens.sectionDefaults` / `blockDefaults`) → the built-in value below.
 * Every value is a name that points to the theme, never a colour or px.
 */
import {
  SECTION_ALIGNS, SECTION_BACKGROUNDS, SECTION_EDGES, SECTION_SPACES, SECTION_WIDTHS,
  type SectionStyle, type SectionVariant,
} from './sectionStyle';

export const STANDARD = 'standard' as const;

/** How a block without own choices looked before the defaults could be edited. */
export const BUILTIN_SECTION_DEFAULTS: SectionStyle = {
  background: 'default', width: 'normal', spaceTop: 'md', spaceBottom: 'md', align: 'left', edge: 'none',
};

export const SECTION_OPTIONS: { readonly [K in keyof SectionStyle]: readonly SectionStyle[K][] } = {
  background: SECTION_BACKGROUNDS,
  width: SECTION_WIDTHS,
  spaceTop: SECTION_SPACES,
  spaceBottom: SECTION_SPACES,
  align: SECTION_ALIGNS,
  edge: SECTION_EDGES,
};
export const SECTION_KEYS = Object.keys(SECTION_OPTIONS) as (keyof SectionStyle)[];

/** The block fields that have a central default. The first option is the built-in one. */
export const BLOCK_DEFAULT_FIELDS = {
  heroAlign: { type: 'hero', field: 'align', options: ['center', 'left'] },
  heroSize: { type: 'hero', field: 'size', options: ['normal', 'large'] },
  featuresStyle: { type: 'features', field: 'style', options: ['cards', 'plain'] },
  ctaStyle: { type: 'cta', field: 'style', options: ['button', 'banner'] },
  faqStyle: { type: 'faq', field: 'style', options: ['accordion', 'list'] },
} as const;
export type BlockDefaultKey = keyof typeof BLOCK_DEFAULT_FIELDS;
export type BlockDefaults = { [K in BlockDefaultKey]: (typeof BLOCK_DEFAULT_FIELDS)[K]['options'][number] };
export const BLOCK_DEFAULT_KEYS = Object.keys(BLOCK_DEFAULT_FIELDS) as BlockDefaultKey[];

/** The part of the theme that is needed here (a structural type, so that the theme model can import this file). */
export type ThemeBlockDefaults = {
  sectionDefaults?: Partial<SectionStyle>;
  blockDefaults?: Partial<BlockDefaults>;
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Keeps only known fields with known values. Nothing left ⇒ undefined. */
export function parseSectionDefaults(raw: unknown): Partial<SectionStyle> | undefined {
  if (!isObj(raw)) return undefined;
  const entries = SECTION_KEYS.filter((k) => (SECTION_OPTIONS[k] as readonly unknown[]).includes(raw[k])).map((k) => [k, raw[k]]);
  return entries.length ? Object.fromEntries(entries) as Partial<SectionStyle> : undefined;
}

export function parseBlockDefaults(raw: unknown): Partial<BlockDefaults> | undefined {
  if (!isObj(raw)) return undefined;
  const entries = BLOCK_DEFAULT_KEYS
    .filter((k) => (BLOCK_DEFAULT_FIELDS[k].options as readonly unknown[]).includes(raw[k])).map((k) => [k, raw[k]]);
  return entries.length ? Object.fromEntries(entries) as Partial<BlockDefaults> : undefined;
}

/** What "Standard" means for sections right now. */
export function sectionDefaultsOf(theme: ThemeBlockDefaults): SectionStyle {
  return { ...BUILTIN_SECTION_DEFAULTS, ...theme.sectionDefaults };
}

/** The style a block is drawn with. The text's tone must be read from this, never from the stored variant. */
export function resolveSectionStyle(variant: SectionVariant | undefined, theme: ThemeBlockDefaults): SectionStyle {
  const out: Record<string, string> = { ...sectionDefaultsOf(theme) };
  for (const k of SECTION_KEYS) if (variant?.[k] !== undefined) out[k] = variant[k] as string;
  return out as SectionStyle;
}

/** What "Standard" means for one of the block fields right now. */
export function blockDefaultOf(key: BlockDefaultKey, theme: ThemeBlockDefaults): string {
  return theme.blockDefaults?.[key] ?? BLOCK_DEFAULT_FIELDS[key].options[0];
}

export function blockDefaultKey(type: string, field: string): BlockDefaultKey | undefined {
  return BLOCK_DEFAULT_KEYS.find((k) => BLOCK_DEFAULT_FIELDS[k].type === type && BLOCK_DEFAULT_FIELDS[k].field === field);
}

/** The props with "standard" replaced by the theme's value. The same object if nothing needs replacing. */
export function resolveBlockProps(
  type: string, props: Record<string, unknown>, theme: ThemeBlockDefaults,
): Record<string, unknown> {
  let out = props;
  for (const key of BLOCK_DEFAULT_KEYS) {
    const def = BLOCK_DEFAULT_FIELDS[key];
    if (def.type === type && props[def.field] === STANDARD) out = { ...out, [def.field]: blockDefaultOf(key, theme) };
  }
  return out;
}

/**
 * Format 1 always stored every field, so an untouched field cannot be told from a deliberate
 * choice of the built-in value. It is read as "Standard", which looks
 * the same until the theme's defaults are changed.
 */
export function upgradeV1Props(type: string, props: Record<string, unknown>): Record<string, unknown> {
  let out = props;
  for (const key of BLOCK_DEFAULT_KEYS) {
    const def = BLOCK_DEFAULT_FIELDS[key];
    if (def.type === type && props[def.field] === def.options[0]) out = { ...out, [def.field]: STANDARD };
  }
  return out;
}

export function upgradeV1Variant(variant: SectionVariant | undefined): SectionVariant | undefined {
  if (!variant) return undefined;
  const kept = SECTION_KEYS.filter((k) => variant[k] !== undefined && variant[k] !== BUILTIN_SECTION_DEFAULTS[k]);
  return kept.length ? Object.fromEntries(kept.map((k) => [k, variant[k]])) as SectionVariant : undefined;
}
