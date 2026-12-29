import { describe, expect, it } from 'vitest';
import { mosaicCells } from './mosaic';

/** Places the cells like CSS grid does, and returns the number of empty cells (null ⇒ a cell does not fit). */
function holes(cells: { cols: number; rows: number }[]): number {
  const grid: boolean[][] = [];
  const row = (y: number) => (grid[y] ??= Array(6).fill(false));
  let [x, y] = [0, 0];
  for (const { cols, rows } of cells) {
    for (;;) {
      if (x + cols > 6) { x = 0; y += 1; }
      let free = true;
      for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) if (row(y + r)[x + c]) free = false;
      if (free) break;
      x += 1;
    }
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) row(y + r)[x + c] = true;
    x += cols;
  }
  return grid.flat().filter((v) => !v).length;
}

describe('mosaic', () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))('%i images fill every row, on a phone and on a wide screen', (n) => {
    const cells = mosaicCells(n);
    expect(cells).toHaveLength(n);
    expect(holes(cells.map((c) => ({ cols: c.small, rows: 1 })))).toBe(0);
    expect(holes(cells.map((c) => ({ cols: c.wide, rows: c.tall ? 2 : 1 })))).toBe(0);
    // The first one is the largest.
    const area = (c: (typeof cells)[number]) => c.wide * (c.tall ? 2 : 1);
    for (const c of cells.slice(1)) expect(area(c)).toBeLessThan(area(cells[0]));
  });
  it('no images ⇒ no cells', () => expect(mosaicCells(0)).toEqual([]));
});
