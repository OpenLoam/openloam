import type React from 'react';

/**
 * Shared section style for all blocks (the investigation, section 2.1). The values are names
 * that point to the theme's CSS variables, never colours or px, so that the pages
 * follow the Design tab. A block stores only the fields it adjusts (`SectionVariant`); the rest
 * is "Standard" and comes from the theme (`resolveSectionStyle` in blockDefaults.ts).
 * Removing or renaming a value requires a migration.
 */
export const SECTION_BACKGROUNDS = ['default', 'muted', 'primary', 'dark'] as const;
export const SECTION_WIDTHS = ['narrow', 'normal', 'wide', 'full'] as const;
export const SECTION_SPACES = ['none', 'sm', 'md', 'lg'] as const;
export const SECTION_ALIGNS = ['left', 'center'] as const;
/** The shape of the section's upper edge. `none` ⇒ straight, as before the choice existed. */
export const SECTION_EDGES = ['none', 'wave', 'slant', 'curve'] as const;

export type SectionStyle = {
  background: (typeof SECTION_BACKGROUNDS)[number];
  width: (typeof SECTION_WIDTHS)[number];
  spaceTop: (typeof SECTION_SPACES)[number];
  spaceBottom: (typeof SECTION_SPACES)[number];
  align: (typeof SECTION_ALIGNS)[number];
  edge: (typeof SECTION_EDGES)[number];
};
/** What a block stores: only its own adjustments. */
export type SectionVariant = Partial<SectionStyle>;

/** Dark backgrounds switch to light text, like the header's `dark` mode. */
export type Tone = 'light' | 'dark';
export function toneOf(style: SectionStyle): Tone {
  return style.background === 'primary' || style.background === 'dark' ? 'dark' : 'light';
}

const BG_CLASS: Record<SectionStyle['background'], string> = {
  default: 'bg-background text-foreground',
  muted: 'bg-section text-foreground',
  // Both always have light text (see toneOf), also when the theme's surface is dark.
  primary: 'bg-primary text-primary-foreground dark:bg-deep dark:text-white',
  dark: 'bg-foreground text-background dark:bg-black/40 dark:text-foreground',
};

// `max-w-6xl` never exceeds the theme's content width (tailwind.config.ts); the narrower ones never
// reach it. "Full width" is the one deliberate exception.
const WIDTH_CLASS: Record<SectionStyle['width'], string> = {
  narrow: 'max-w-2xl',
  normal: 'max-w-4xl',
  wide: 'max-w-6xl',
  full: 'max-w-none',
};

// The spacing follows the theme's section spacing (--section-py, Design → Layout).
const SPACE: Record<SectionStyle['spaceTop'], string> = {
  none: '0',
  sm: 'calc(var(--section-py, 4rem) * 0.5)',
  md: 'var(--section-py, 4rem)',
  lg: 'calc(var(--section-py, 4rem) * 1.5)',
};

/**
 * The edge is drawn above the section, on top of the section before it, so it fits any neighbour
 * (also an image or a gradient). The heroes' own space below is larger than what it covers.
 */
export const EDGE_HEIGHT = 'clamp(28px, 5vw, 72px)';
/** In a 1000 × 80 box, stretched to the section's width. The lowest strip is the pixel that overlaps the section. */
export const EDGE_PATHS: Record<Exclude<SectionStyle['edge'], 'none'>, string> = {
  wave: 'M0 40 C150 90 300 0 500 38 S850 80 1000 30 V80 H0Z',
  slant: 'M0 78.6 L1000 8 V80 H0Z',
  curve: 'M0 78.6 Q500 -30 1000 78.6 V80 H0Z',
};
/** The same colours as BG_CLASS. `dark` is translucent on a dark surface, hence the opaque page colour under it. */
export const EDGE_FILL_CLASS: Record<SectionStyle['background'], string> = {
  default: 'fill-background',
  muted: 'fill-[hsl(var(--section-bg))]',
  primary: 'fill-primary dark:fill-deep',
  dark: 'fill-foreground dark:fill-black/40',
};

/**
 * What the next section's edge needs from this one:
 * `add` ⇒ extra room, `atLeast` ⇒ the edge fits in the existing room (same background, so it is not visible).
 */
export type EdgeRoom = 'add' | 'atLeast';

const roomBelow = (space: string, room?: EdgeRoom) => {
  if (room === 'add') return `calc(${space === '0' ? '0px' : space} + ${EDGE_HEIGHT})`;
  if (room === 'atLeast') return space === '0' ? EDGE_HEIGHT : `max(${space}, ${EDGE_HEIGHT})`;
  return space;
};

/** Classes and style for the section and its inner container. */
export function sectionPresentation(style: SectionStyle, room?: EdgeRoom): {
  outerClass: string;
  outerStyle: React.CSSProperties;
  innerClass: string;
} {
  return {
    outerClass: BG_CLASS[style.background],
    outerStyle: { paddingTop: SPACE[style.spaceTop], paddingBottom: roomBelow(SPACE[style.spaceBottom], room) },
    innerClass: `mx-auto px-4 ${WIDTH_CLASS[style.width]}${style.align === 'center' ? ' text-center' : ''}`,
  };
}
