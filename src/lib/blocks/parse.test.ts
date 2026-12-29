import { z } from 'zod';
import {
  parseBlocksDoc, walkBlocks, collectIssues, hasBlockingIssues, sanitizeBlocksDoc,
  createBlock, cloneBlock, type BlocksDoc,
} from './parse';
import { BLOCK_DEFS, BLOCK_TYPES, blockDefaults, type BlockDef } from './defs';
import { BUILTIN_SECTION_DEFAULTS } from './blockDefaults';
import { sectionPresentation, toneOf } from './sectionStyle';

describe('block definitions', () => {
  it.each(BLOCK_TYPES)('%s has default values that pass its own schema', (type) => {
    const def = BLOCK_DEFS[type];
    const defaults = blockDefaults(type);
    expect(def.schema.safeParse(defaults).success).toBe(true);
    // Every form field exists in the schema, and vice versa.
    expect(def.fields.map((f) => f.name).sort()).toEqual(Object.keys(def.schema.shape).sort());
  });

  it('no block in v0.1 is a layout block', () => {
    expect(BLOCK_TYPES.filter((t) => BLOCK_DEFS[t].container)).toEqual([]);
  });

  it('createBlock gives unique ids and default values', () => {
    const a = createBlock('cta');
    const b = createBlock('cta');
    expect(a.id).not.toBe(b.id);
    expect(a.props).toEqual(blockDefaults('cta'));
    expect(() => createBlock('nope')).toThrow();
  });

  it('cloneBlock changes the id and shares no objects', () => {
    const a = createBlock('faq');
    (a.props.items as unknown[]).push({ question: 'F', answer: 'S' });
    const b = cloneBlock(a);
    expect(b.id).not.toBe(a.id);
    (b.props.items as { question: string }[])[0].question = 'ändrad';
    expect((a.props.items as { question: string }[])[0].question).toBe('F');
  });
});

describe('parseBlocksDoc', () => {
  it('tolerates broken input without crashing', () => {
    for (const raw of [null, undefined, '', '{', 42, [], { v: 1 }, { blocks: 'x' }]) {
      expect(parseBlocksDoc(raw).doc).toEqual({ v: 2, blocks: [] });
    }
    expect(parseBlocksDoc('{').warnings[0].code).toBe('invalidJson');
  });

  it('rejects unknown version', () => {
    const r = parseBlocksDoc({ v: 3, blocks: [{ id: 'a', type: 'text', props: {} }] });
    expect(r.doc.blocks).toEqual([]);
    expect(r.warnings).toEqual([{ code: 'unknownVersion', detail: '3' }]);
  });

  it('reads a JSON string and fills in default values', () => {
    const r = parseBlocksDoc(JSON.stringify({ v: 1, blocks: [{ id: 'a', type: 'hero', props: { title: 'Hej' } }] }));
    expect(r.warnings).toEqual([]);
    expect(r.doc.blocks[0]).toEqual({ id: 'a', type: 'hero', props: { ...blockDefaults('hero'), title: 'Hej' } });
  });

  it('skips unknown block type with a warning, keeps the rest', () => {
    const r = parseBlocksDoc({ v: 1, blocks: [
      { id: 'a', type: 'carousel', props: {} },
      { id: 'b', type: 'text', props: { html: '<p>x</p>' } },
      'skräp',
    ] });
    expect(r.doc.blocks.map((b) => b.id)).toEqual(['b']);
    expect(r.warnings.map((w) => w.code)).toEqual(['unknownType', 'invalidBlock']);
    expect(r.warnings[0]).toMatchObject({ blockId: 'a', type: 'carousel' });
  });

  it('fields with the wrong type get a default value, other fields are kept', () => {
    const r = parseBlocksDoc({ v: 1, blocks: [
      { id: 'a', type: 'imageText', props: { heading: 'Rubrik', imagePosition: 'diagonal', image: 'javascript:alert(1)' } },
    ] });
    const p = r.doc.blocks[0].props;
    expect(p.heading).toBe('Rubrik');
    expect(p.imagePosition).toBe('left');
    expect(p.image).toBe('');
    expect(r.warnings.map((w) => w.detail).sort()).toEqual(['image', 'imagePosition']);
  });

  it('removes unknown fields in props', () => {
    const r = parseBlocksDoc({ v: 1, blocks: [{ id: 'a', type: 'text', props: { html: '', onclick: 'x' } }] });
    expect(r.doc.blocks[0].props).toEqual({ html: '' });
  });

  it('gives new ids for missing or duplicated id', () => {
    const r = parseBlocksDoc({ v: 1, blocks: [
      { id: 'a', type: 'text', props: {} },
      { id: 'a', type: 'text', props: {} },
      { type: 'text', props: {} },
    ] });
    const ids = r.doc.blocks.map((b) => b.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe('a');
    expect(r.warnings.map((w) => w.code)).toEqual(['duplicateId']);
  });

  it('parses section style and rescues valid fields', () => {
    const r = parseBlocksDoc({ v: 1, blocks: [
      { id: 'a', type: 'text', props: {}, variant: { background: 'muted' } },
      { id: 'b', type: 'text', props: {}, variant: { background: '#ff0000', width: 'wide' } },
      { id: 'c', type: 'text', props: {} },
    ] });
    expect(r.doc.blocks[0].variant).toEqual({ background: 'muted' });
    expect(r.doc.blocks[1].variant).toEqual({ width: 'wide' });
    expect(r.doc.blocks[2].variant).toBeUndefined();
    expect(r.warnings.map((w) => w.code)).toEqual(['invalidVariant']);
  });

  it('ignores children on blocks that are not layout blocks', () => {
    const r = parseBlocksDoc({ v: 1, blocks: [
      { id: 'a', type: 'text', props: {}, children: [{ id: 'b', type: 'text', props: {} }] },
    ] });
    expect(r.doc.blocks[0].children).toBeUndefined();
    expect(r.warnings).toEqual([{ code: 'childrenIgnored', blockId: 'a', type: 'text' }]);
  });

  describe('with a layout block (like the column block later)', () => {
    const defs: Record<string, BlockDef> = {
      ...BLOCK_DEFS,
      columns: {
        type: 'columns',
        schema: z.object({ ratio: z.enum(['1-1', '2-1']).default('1-1') }),
        fields: [{ name: 'ratio', kind: 'choice', options: ['1-1', '2-1'] }],
        container: { allow: ['text', 'imageText', 'cta'], max: 2 },
      },
    };

    it('reads two levels and walks through them in reading order', () => {
      const raw = { v: 1, blocks: [
        { id: 'h', type: 'hero', props: {} },
        { id: 'c', type: 'columns', props: {}, children: [
          { id: 'c1', type: 'text', props: {} },
          { id: 'c2', type: 'cta', props: {} },
        ] },
        { id: 't', type: 'text', props: {} },
      ] };
      const { doc, warnings } = parseBlocksDoc(raw, defs);
      expect(warnings).toEqual([]);
      const order: string[] = [];
      walkBlocks(doc.blocks, (b, depth) => order.push(`${b.id}@${depth}`));
      expect(order).toEqual(['h@1', 'c@1', 'c1@2', 'c2@2', 't@1']);
    });

    it('rejects the third level, disallowed children and too many children', () => {
      const raw = { v: 1, blocks: [
        { id: 'c', type: 'columns', props: {}, children: [
          { id: 'x', type: 'hero', props: {} },
          { id: 'c1', type: 'text', props: {} },
          { id: 'c2', type: 'text', props: {} },
          { id: 'c3', type: 'text', props: {} },
        ] },
      ] };
      const { doc, warnings } = parseBlocksDoc(raw, defs);
      expect(doc.blocks[0].children!.map((b) => b.id)).toEqual(['c1', 'c2']);
      expect(warnings.map((w) => w.code)).toEqual(['childNotAllowed', 'tooManyChildren']);

      const nested = { v: 1, blocks: [
        { id: 'a', type: 'columns', props: {}, children: [
          { id: 'b', type: 'columns', props: {}, children: [{ id: 'c', type: 'text', props: {} }] },
        ] },
      ] };
      const deep = parseBlocksDoc(nested, { ...defs, columns: { ...defs.columns, container: { allow: ['columns', 'text'] } } });
      expect(deep.doc.blocks[0].children![0].children).toBeUndefined();
      expect(deep.warnings.map((w) => w.code)).toEqual(['tooDeep']);
    });

    it('the alt text check reaches the children', () => {
      const { doc } = parseBlocksDoc({ v: 1, blocks: [
        { id: 'c', type: 'columns', props: {}, children: [
          { id: 'i', type: 'imageText', props: { image: 'https://x.se/a.jpg' } },
        ] },
      ] }, defs);
      const issues = collectIssues(doc, defs);
      expect(issues).toContainEqual({ blockId: 'i', type: 'imageText', code: 'imageAltMissing', severity: 'error' });
    });
  });
});

describe('collectIssues', () => {
  const doc = (blocks: BlocksDoc['blocks']): BlocksDoc => ({ v: 2, blocks });

  it('image without alt text blocks publishing, with alt text it does not', () => {
    const noAlt = doc([{ id: 'a', type: 'imageText', props: { ...blockDefaults('imageText'), image: 'https://x.se/a.jpg' } }]);
    expect(hasBlockingIssues(collectIssues(noAlt))).toBe(true);
    const withAlt = doc([{ id: 'a', type: 'imageText', props: { ...blockDefaults('imageText'), image: 'https://x.se/a.jpg', alt: 'En katt' } }]);
    expect(hasBlockingIssues(collectIssues(withAlt))).toBe(false);
    const whitespace = doc([{ id: 'a', type: 'imageText', props: { ...blockDefaults('imageText'), image: 'https://x.se/a.jpg', alt: '   ' } }]);
    expect(hasBlockingIssues(collectIssues(whitespace))).toBe(true);
  });

  it('the page\'s own content: missing on a system page, unused on a custom page, duplicate', () => {
    const pc = (id: string) => ({ id, type: 'pageContent', props: {} });
    expect(collectIssues(doc([]), undefined, { native: true }).map((i) => i.code)).toEqual(['pageContentMissing']);
    expect(collectIssues(doc([pc('a')]), undefined, { native: true })).toEqual([]);
    expect(collectIssues(doc([pc('a')])).map((i) => i.code)).toEqual(['pageContentUnused']);
    expect(collectIssues(doc([pc('a'), pc('b')]), undefined, { native: true }).map((i) => i.code)).toEqual(['pageContentDuplicate']);
    expect(hasBlockingIssues(collectIssues(doc([pc('a'), pc('b')]), undefined, { native: true }))).toBe(false);
  });

  it('features and dynamic blocks: default values and warnings', () => {
    expect(collectIssues(doc([{ id: 'f', type: 'features', props: blockDefaults('features') }])).map((i) => i.code)).toEqual(['featuresEmpty']);
    expect(collectIssues(doc([{ id: 's', type: 'services', props: blockDefaults('services') }]))).toEqual([]);
    const badLimit = doc([{ id: 's', type: 'courses', props: { ...blockDefaults('courses'), limit: '100' } }]);
    expect(hasBlockingIssues(collectIssues(badLimit))).toBe(true);
    expect(collectIssues(doc([{ id: 'h', type: 'hero', props: { ...blockDefaults('hero'), title: 'X', background: 'image' } }])).map((i) => i.code))
      .toEqual(['heroImageMissing']);
  });

  it('invalid fields block publishing', () => {
    const d = doc([{ id: 'a', type: 'cta', props: { ...blockDefaults('cta'), buttonHref: 'javascript:alert(1)' } }]);
    expect(collectIssues(d).map((i) => i.code)).toContain('invalidFields');
    expect(hasBlockingIssues(collectIssues(d))).toBe(true);
  });

  it('warns about two hero blocks and an invalid video, but does not block', () => {
    const d = doc([
      { id: 'a', type: 'hero', props: { ...blockDefaults('hero'), title: 'A' } },
      { id: 'b', type: 'hero', props: { ...blockDefaults('hero'), title: 'B' } },
      { id: 'v', type: 'video', props: { ...blockDefaults('video'), url: 'https://example.com/film.mp4', title: 'Film' } },
    ]);
    const issues = collectIssues(d);
    expect(issues.map((i) => i.code)).toEqual(['multipleHeroes', 'videoUrlInvalid']);
    expect(hasBlockingIssues(issues)).toBe(false);
  });
});

describe('sanitizeBlocksDoc', () => {
  it('sanitizes the RichTextEditor\'s HTML, also raw-html blocks', () => {
    const evil = btoa(encodeURIComponent('<img src=x onerror="alert(1)">'));
    const d: BlocksDoc = { v: 2, blocks: [
      { id: 'a', type: 'text', props: { html: `<p onclick="x()">Hej</p><script>alert(1)</script><div data-type="raw-html" data-html="${evil}"></div>` } },
      { id: 'b', type: 'cta', props: { ...blockDefaults('cta'), text: '<b>rör ej</b>' } },
    ] };
    const out = sanitizeBlocksDoc(d);
    const html = out.blocks[0].props.html as string;
    expect(html).toContain('Hej');
    expect(html).not.toMatch(/onclick|<script/);
    const encoded = /data-html="([^"]+)"/.exec(html)![1];
    expect(decodeURIComponent(atob(encoded))).not.toContain('onerror');
    // Plain text (not richtext) is left untouched; React escapes it on render.
    expect(out.blocks[1].props.text).toBe('<b>rör ej</b>');
  });
});

describe('section style', () => {
  it('dark backgrounds give light text', () => {
    expect(toneOf({ ...BUILTIN_SECTION_DEFAULTS, background: 'primary' })).toBe('dark');
    expect(toneOf({ ...BUILTIN_SECTION_DEFAULTS, background: 'muted' })).toBe('light');
  });

  it('uses the theme\'s variables, no fixed colors', () => {
    const p = sectionPresentation({ ...BUILTIN_SECTION_DEFAULTS, background: 'dark', spaceTop: 'lg', align: 'center' });
    expect(p.outerClass).toContain('bg-foreground');
    expect(String(p.outerStyle.paddingTop)).toContain('var(--section-py');
    expect(p.innerClass).toContain('text-center');
    expect(JSON.stringify(p)).not.toMatch(/#[0-9a-f]{3,6}|\d+px/i);
  });
});

describe('richtextImagesWithoutAlt', () => {
  it('counts images without (or with empty) alt text', async () => {
    const { richtextImagesWithoutAlt } = await import('./defs');
    expect(richtextImagesWithoutAlt('<p>x</p>')).toBe(0);
    expect(richtextImagesWithoutAlt('<img src="a.jpg" alt="Katt"><img src="b.jpg"><img alt="" src="c.jpg"><img alt=" "/>')).toBe(3);
    expect(richtextImagesWithoutAlt(undefined)).toBe(0);
  });
});
