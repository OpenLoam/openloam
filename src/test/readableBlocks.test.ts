import { describe, it, expect } from 'vitest';
import { BLOCK_MODULES, READABLE_BLOCKS, readableBlocks } from '../../supabase/functions/_shared/readableBlocks';
import { BLOCK_DEFS } from '@/lib/blocks/defs';

// What an AI may read of a page (edge function) must be decided for every block and field in src/.
const READ_AS: Record<string, unknown> = { text: 'text', textarea: 'text', href: 'text', url: 'film', richtext: 'html', faqItems: ['question', 'answer'], featureItems: ['title', 'text'], imageItems: ['alt', 'overlayText', 'href'], quoteItems: ['text'] };

describe('readable blocks: edge function and block definitions agree', () => {
  it('every block except the campaign blocks, every text field, and no addresses or design choices', () => {
    const expected = Object.fromEntries(Object.values(BLOCK_DEFS).filter((d) => !d.campaignOnly)
      .map((d) => [d.type, Object.fromEntries(d.fields.filter((f) => f.kind in READ_AS).map((f) => [f.name, READ_AS[f.kind]]))]));
    expect(READABLE_BLOCKS).toEqual(expected);
  });

  it('knows which module each block belongs to', () => {
    expect(BLOCK_MODULES).toEqual(Object.fromEntries(Object.values(BLOCK_DEFS).filter((d) => d.module).map((d) => [d.type, d.module])));
  });

  it('leaves out the blocks of a module that is off, and nested blocks', () => {
    const blocks = [...Object.keys(BLOCK_MODULES), 'cta'].map((type) => ({ type, props: { heading: type }, children: [{ type: 'courses', props: { heading: 'nested' } }] }));
    expect(readableBlocks({ v: 2, blocks }, Object.values(BLOCK_MODULES))).toEqual([{ type: 'cta', heading: 'cta' }]);
    expect(readableBlocks({ v: 2, blocks }, ['blog']).map((b) => b.type)).toEqual(['services', 'courses', 'events', 'cta']);
    expect(JSON.stringify(readableBlocks({ v: 2, blocks }))).not.toContain('nested');
  });

  it('gives only the quotes that the page shows, and never whose they are', () => {
    const items = [{ text: ' ', name: 'Empty' }, { text: 'First', name: 'Anna', role: 'Student' }, { text: 'Second', name: 'Bo' }];
    const quotes = (props: Record<string, unknown>) => readableBlocks({ v: 2, blocks: [{ type: 'quotes', props: { items, ...props } }] })[0].items;
    expect(quotes({ source: 'own', layout: 'cards' })).toEqual([{ text: 'First' }, { text: 'Second' }]);
    expect(quotes({ source: 'own', layout: 'single' })).toEqual([{ text: 'First' }]);
    expect(quotes({})).toEqual([{ text: 'First' }]);
    expect(quotes({ source: 'reviews', layout: 'cards' })).toEqual([]);
  });

  it('says that a block has a film, never which one', () => {
    const read = (type: string, props: Record<string, unknown>) => readableBlocks({ v: 2, blocks: [{ type, props }] })[0];
    expect(read('video', { url: 'https://vimeo.com/1', title: 'A' })).toEqual({ type: 'video', hasFilm: true, title: 'A' });
    expect(read('hero', { videoUrl: 'https://vimeo.com/1' })).toEqual({ type: 'hero', hasFilm: true });
    for (const url of ['', ' ', null, 5, undefined]) expect(read('video', { url })).toEqual({ type: 'video' });
  });

  it('leaves out what is not a text, and survives a broken document', () => {
    expect(readableBlocks({ v: 2, blocks: [{ type: 'cta', props: { heading: 'A', style: 'bold', buttonHref: 5 } }, 'x', { props: {} }] })).toEqual([{ type: 'cta', heading: 'A' }]);
    for (const doc of [null, 'x', [], { blocks: 'x' }]) expect(readableBlocks(doc)).toEqual([]);
  });
});
