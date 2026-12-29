import { BLOCKS_VERSION, cloneBlock, parseBlocksDoc, type BlocksDoc } from './parse';

/**
 * The blocks of a copied page: new ids, and without the "Page's own content" block
 * (the copy is a page of its own, and it has no own content to show).
 */
export function duplicateBlocks(raw: unknown): BlocksDoc {
  const { doc } = parseBlocksDoc(raw);
  return { v: BLOCKS_VERSION, blocks: doc.blocks.filter((b) => b.type !== 'pageContent').map(cloneBlock) };
}

/** First free slug of the form `<base>-kopia`, `<base>-kopia-2`, … (at most 100 characters). */
export function copySlug(base: string, taken: Iterable<string>, suffix = 'kopia'): string {
  const used = new Set(taken);
  const stem = base.slice(0, 100 - suffix.length - 4).replace(/-+$/, '');
  for (let n = 1; n < 1000; n += 1) {
    const candidate = n === 1 ? `${stem}-${suffix}` : `${stem}-${suffix}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${stem}-${suffix}-${Date.now().toString(36)}`;
}
