import { describe, expect, it } from 'vitest';
import { DEFAULT_TOKENS, parseDesignTokens } from '@/lib/designTokens';
import {
  BLOCK_DEFAULT_FIELDS, BLOCK_DEFAULT_KEYS, BUILTIN_SECTION_DEFAULTS, blockDefaultOf, resolveBlockProps, resolveSectionStyle,
} from './blockDefaults';
import { BLOCK_DEFS } from './defs';
import { applyPresetTokens } from '@/lib/designPresets';
import { parseBlocksDoc, sanitizeBlocksDoc } from './parse';
import { toneOf } from './sectionStyle';

const read = (extra: Record<string, unknown>) => parseDesignTokens(JSON.stringify({ ...DEFAULT_TOKENS, ...extra }));

describe('inheritance: own choice → theme → built-in', () => {
  it('an untouched theme gives the built-in style', () => {
    expect(resolveSectionStyle(undefined, DEFAULT_TOKENS)).toEqual(BUILTIN_SECTION_DEFAULTS);
  });
  it('the properties are independent of each other', () => {
    const theme = { sectionDefaults: { background: 'dark', width: 'wide' } } as const;
    expect(resolveSectionStyle({ background: 'muted' }, theme)).toEqual({ ...BUILTIN_SECTION_DEFAULTS, background: 'muted', width: 'wide' });
  });
  it('the text tone follows the resolved background', () => {
    const theme = { sectionDefaults: { background: 'dark' } } as const;
    expect(toneOf(resolveSectionStyle(undefined, theme))).toBe('dark');
    expect(toneOf(resolveSectionStyle({ background: 'default' }, theme))).toBe('light');
  });
  it('"standard" in a block field becomes the theme\'s value, an own choice stays', () => {
    const theme = { blockDefaults: { heroAlign: 'left', ctaStyle: 'banner' } } as const;
    expect(resolveBlockProps('hero', { align: 'standard', size: 'standard', background: 'standard' }, theme))
      .toEqual({ align: 'left', size: 'normal', background: 'standard' });
    expect(resolveBlockProps('hero', { align: 'center' }, theme).align).toBe('center');
    expect(resolveBlockProps('faq', { style: 'standard' }, theme).style).toBe('accordion');
    const untouched = { html: 'x' };
    expect(resolveBlockProps('text', untouched, theme)).toBe(untouched);
  });
  it('every field with a central default starts on standard in the block', () => {
    for (const key of BLOCK_DEFAULT_KEYS) {
      const { type, field, options } = BLOCK_DEFAULT_FIELDS[key];
      expect((BLOCK_DEFS[type].schema.parse({}) as Record<string, unknown>)[field], key).toBe('standard');
      expect(BLOCK_DEFS[type].fields.find((f) => f.name === field)?.options, key).toEqual(['standard', ...options]);
    }
  });
});

describe('the defaults in design_tokens', () => {
  it('older tokens without the keys are unchanged', () => {
    const t = read({});
    expect(t).not.toHaveProperty('sectionDefaults');
    expect(t).not.toHaveProperty('blockDefaults');
  });
  it('survive a round trip; unknown fields and values are dropped', () => {
    const t = read({
      sectionDefaults: { background: 'muted', width: '900px', align: 7, color: '#fff' },
      blockDefaults: { faqStyle: 'list', ctaStyle: 'huge', other: 'x' },
    });
    expect(t.sectionDefaults).toEqual({ background: 'muted' });
    expect(t.blockDefaults).toEqual({ faqStyle: 'list' });
    expect(parseDesignTokens(JSON.stringify(t))).toEqual(t);
    expect(blockDefaultOf('ctaStyle', t)).toBe('button');
  });
  it('broken values never crash', () => {
    for (const bad of [null, 'x', 1, [], ['muted'], { background: { a: 1 } }]) {
      expect(read({ sectionDefaults: bad, blockDefaults: bad })).not.toHaveProperty('sectionDefaults');
    }
  });
});

describe('format 1 is read as Standard, format 2 literally', () => {
  const blocks = [
    { id: 'a', type: 'text', props: {}, variant: { ...BUILTIN_SECTION_DEFAULTS } },
    { id: 'b', type: 'text', props: {}, variant: { ...BUILTIN_SECTION_DEFAULTS, background: 'muted' } },
    { id: 'c', type: 'hero', props: { title: 'x', align: 'center', size: 'large' } },
    { id: 'd', type: 'cta', props: { style: 'button' } },
  ];
  it('format 1: built-in values become Standard, other choices are kept', () => {
    const { doc, warnings } = parseBlocksDoc({ v: 1, blocks });
    expect(warnings).toEqual([]);
    expect(doc.blocks[0].variant).toBeUndefined();
    expect(doc.blocks[1].variant).toEqual({ background: 'muted' });
    expect(doc.blocks[2].props).toMatchObject({ align: 'standard', size: 'large' });
    expect(doc.blocks[3].props.style).toBe('standard');
  });
  it('format 2: an explicit choice is kept even when it equals the built-in value', () => {
    const { doc } = parseBlocksDoc({ v: 2, blocks });
    expect(doc.blocks[0].variant).toEqual(BUILTIN_SECTION_DEFAULTS);
    expect(doc.blocks[2].props).toMatchObject({ align: 'center', size: 'large' });
    expect(doc.blocks[3].props.style).toBe('button');
  });
  it('a missing design field is Standard in both formats', () => {
    for (const v of [1, 2]) {
      expect(parseBlocksDoc({ v, blocks: [{ id: 'x', type: 'faq', props: {} }] }).doc.blocks[0].props.style).toBe('standard');
    }
  });
});

describe('switching preset', () => {
  it('keeps the site\'s block defaults, unless a custom preset has its own', () => {
    const current = { ...DEFAULT_TOKENS, sectionDefaults: { width: 'wide' }, blockDefaults: { faqStyle: 'list' } } as const;
    const next = applyPresetTokens(current, DEFAULT_TOKENS);
    expect(next.sectionDefaults).toEqual({ width: 'wide' });
    expect(next.blockDefaults).toEqual({ faqStyle: 'list' });
    expect(applyPresetTokens(current, { ...DEFAULT_TOKENS, sectionDefaults: { background: 'muted' } }).sectionDefaults).toEqual({ background: 'muted' });
    expect(applyPresetTokens(DEFAULT_TOKENS, DEFAULT_TOKENS)).not.toHaveProperty('sectionDefaults');
  });
});

describe('a saved page', () => {
  it('is written as format 2 and reads back the same, also after a version 1 page was opened', () => {
    const v1 = { v: 1, blocks: [
      { id: 'a', type: 'text', props: { html: '<p>x</p>' }, variant: { ...BUILTIN_SECTION_DEFAULTS, align: 'center' } },
      { id: 'b', type: 'faq', props: { style: 'accordion' } },
    ] };
    const saved = JSON.parse(JSON.stringify(sanitizeBlocksDoc(parseBlocksDoc(v1).doc)));
    expect(saved.v).toBe(2);
    expect(saved.blocks[0].variant).toEqual({ align: 'center' });
    expect(parseBlocksDoc(saved).doc).toEqual(parseBlocksDoc(v1).doc);
  });
});
