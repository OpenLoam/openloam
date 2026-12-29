import { describe, expect, it } from 'vitest';
import { HORIZON_HEIGHT, horizonSvg } from './heroPatterns';

const paths = (uri: string) => {
  const svg = decodeURIComponent(uri.replace('data:image/svg+xml,', ''));
  return {
    svg,
    lines: [...svg.matchAll(/ d='M ([^']+)'/g)].map((m) => m[1].split(' L ').map((p) => p.split(',').map(Number))),
  };
};

describe('horizonSvg', () => {
  const { svg, lines } = paths(horizonSvg('hsl(150, 30%, 85%)'));

  it('stretches to the hero and keeps the line thickness', () => {
    expect(svg).toContain(`viewBox='0 0 900 ${HORIZON_HEIGHT}' preserveAspectRatio='none'`);
    expect(svg.match(/vector-effect='non-scaling-stroke'/g)).toHaveLength(3);
  });

  it('draws every line from edge to edge, inside the band', () => {
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line[0][0]).toBe(0);
      expect(line[line.length - 1][0]).toBe(900);
      for (const [, y] of line) {
        expect(y).toBeGreaterThan(1);
        expect(y).toBeLessThan(HORIZON_HEIGHT - 1);
      }
    }
  });

  it('is no taller than the smallest bottom padding of a hero (py-10)', () => {
    expect(HORIZON_HEIGHT).toBeLessThanOrEqual(40);
  });
});
