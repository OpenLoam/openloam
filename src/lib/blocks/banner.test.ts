import { describe, expect, it } from 'vitest';
import { blend, contrastRatio, hslToRgb } from '@/lib/contrast';
import { BANNER_LAYER, bannerLayerColor, bannerLayers } from './banner';
import source from '@/components/blocks/visualBlocks.tsx?raw';

const WHITE = { r: 255, g: 255, b: 255 };
const hslHex = (h: number, s: number, l: number) => {
  const { r, g, b } = hslToRgb({ h, s, l });
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};
/** White text on the layer over a white picture: the worst picture there is. */
const worst = (alpha: number) => Math.min(...Array.from({ length: 72 }, (_, i) => i * 5).flatMap((h) =>
  [0, 40, 100].map((s) => contrastRatio(WHITE, blend(hslToRgb(bannerLayerColor(hslHex(h, s, 45))), alpha, WHITE)))));

describe('image banner contrast', () => {
  it('the even layer (centred text, and text to the left on a phone) reaches 4.5:1 on a white picture in every hue', () => {
    expect(worst(BANNER_LAYER.even)).toBeGreaterThanOrEqual(4.5);
  });

  it('text to the left: the layer reaches 4.5:1 everywhere the text can be, i.e. to the left of the fade', () => {
    const { text, fadeFrom, end } = BANNER_LAYER.side;
    expect(worst(text)).toBeGreaterThanOrEqual(4.5);
    // The fade itself would not be enough, so the text must never reach it.
    expect(worst(end)).toBeLessThan(4.5);
    // Widest text: the container (centred, at most 72rem) and the text's share of it.
    const share = Number(/left: '[^']*md:max-w-\[(\d+)%\]'/.exec(source)![1]) / 100;
    for (const width of [768, 1024, 1280, 1920, 3840]) {
      const container = Math.min(width, 1152);
      const textEnd = (width - container) / 2 + 16 + (container - 32) * share;
      expect((textEnd / width) * 100, `${width}px`).toBeLessThan(fadeFrom);
    }
  });

  it('the layer keeps full strength up to where it fades', () => {
    const { side } = bannerLayers('#3d664b');
    expect(side).toMatch(new RegExp(`/ ${BANNER_LAYER.side.text}\\) ${BANNER_LAYER.side.fadeFrom}%, .*/ ${BANNER_LAYER.side.end}\\)\\)$`));
  });
});
