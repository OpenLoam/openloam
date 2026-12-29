import { hexToHslComponents } from '@/lib/theme';

/**
 * The dark layer over the image banner's picture. The picture is unknown, so the layer alone must
 * give white text 4.5:1 also on a white picture (`banner.test.ts` calculates it for every hue).
 */
export const BANNER_LAYER = {
  /** Even layer: centred text, and text to the left on narrow screens, where the text covers the whole width. */
  even: 0.68,
  /** Text to the left from `md`: full strength over the text (at most TEXT_END of the width), then it fades. */
  side: { text: 0.74, fadeFrom: 60, end: 0.12 },
} as const;

/** Same hue as the hero's layer, but darker and calmer, so that every hue reaches the contrast. */
export function bannerLayerColor(hex: string): { h: number; s: number; l: number } {
  const { h, s } = hexToHslComponents(hex);
  return { h, s: Math.min(s, 40), l: 10 };
}

export function bannerLayers(hex: string): { base: string; even: string; side: string } {
  const { h, s, l } = bannerLayerColor(hex);
  const at = (alpha: number) => `hsl(${h} ${s}% ${l}% / ${Number(alpha.toFixed(3))})`;
  const { text, fadeFrom, end } = BANNER_LAYER.side;
  return {
    /** Behind the picture: seen while it loads, or if it is missing. */
    base: `hsl(${h} ${s}% ${l}%)`,
    even: at(BANNER_LAYER.even),
    side: `linear-gradient(90deg, ${at(text)} ${fadeFrom}%, ${at(text * 0.88)} ${fadeFrom + 10}%, ${at(text * 0.5)} ${fadeFrom + 24}%, ${at(end)})`,
  };
}
