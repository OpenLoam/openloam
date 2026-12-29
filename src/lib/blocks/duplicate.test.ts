import { describe, it, expect } from 'vitest';
import { copySlug, duplicateBlocks } from './duplicate';

describe('duplicateBlocks', () => {
  it('gives new ids and removes the page\'s own content', () => {
    const raw = { v: 1, blocks: [
      { id: 'a', type: 'hero', props: { title: 'X' } },
      { id: 'b', type: 'pageContent', props: {} },
      { id: 'c', type: 'text', props: { html: '<p>Y</p>' } },
    ] };
    const doc = duplicateBlocks(raw);
    expect(doc.blocks.map((b) => b.type)).toEqual(['hero', 'text']);
    expect(doc.blocks.map((b) => b.id)).not.toContain('a');
    expect(doc.blocks[0].props.title).toBe('X');
  });
});

describe('copySlug', () => {
  it('finds the first free one', () => {
    expect(copySlug('om', [])).toBe('om-kopia');
    expect(copySlug('om', ['om-kopia', 'om-kopia-2'])).toBe('om-kopia-3');
    expect(copySlug('about', [], 'copy')).toBe('about-copy');
  });
  it('stays within 100 characters and a valid form', () => {
    const slug = copySlug('a'.repeat(100), []);
    expect(slug.length).toBeLessThanOrEqual(100);
    expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});
