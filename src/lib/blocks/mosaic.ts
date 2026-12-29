/**
 * The gallery's mosaic: the first image is large and the rest fill whole rows, for any number of images.
 * The grid has six columns. From `sm`: the large image takes 4 × 2 with two images beside it, and the images
 * that are left are laid three or two per row. On a phone: the large image, then two per row.
 */
export type MosaicCell = {
  /** Columns out of 6 on a phone. */
  small: 3 | 6;
  /** Columns out of 6 from `sm`. */
  wide: 2 | 3 | 4 | 6;
  /** Takes two rows from `sm`. */
  tall?: boolean;
};

export function mosaicCells(count: number): MosaicCell[] {
  if (count < 1) return [];
  const rest = count - 1;
  // Four images: there is no way to fill the rows beside a large one, so it gets a row of its own.
  const ownRow = count === 1 || count === 4;
  const beside = ownRow ? 0 : Math.min(rest, 2);
  const below = rest - beside;
  // Rows of three; what is left over becomes rows of two (1 left ⇒ the last four are 2 + 2).
  const pairs = below % 3 === 0 ? 0 : below % 3 === 2 ? 2 : 4;
  return Array.from({ length: count }, (_, i): MosaicCell => {
    if (i === 0) return ownRow ? { small: 6, wide: 6 } : { small: 6, wide: 4, tall: true };
    const small = i === rest && rest % 2 === 1 ? 6 : 3;
    if (i <= beside) return beside === 1 ? { small, wide: 2, tall: true } : { small, wide: 2 };
    return { small, wide: i > rest - pairs ? 3 : 2 };
  });
}
