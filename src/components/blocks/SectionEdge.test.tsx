import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

const state = vi.hoisted(() => ({ tokens: null as unknown, off: [] as string[] }));
vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: state.tokens, isLoaded: true }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: (m: string) => !state.off.includes(m), isPathEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', setLanguage: async () => {} }) }));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['sv', 'en'] }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('./dynamicBlocks', async (original) => ({ ...(await original<object>()), CoursesBlock: () => null }));

import { BlockRenderer } from './BlockRenderer';
import { parseBlocksDoc } from '@/lib/blocks/parse';
import { BLOCK_DEFS } from '@/lib/blocks/defs';
import { CampaignContext } from '@/components/campaign/campaignContext';
import type { Campaign } from '@/hooks/useCampaign';
import { SECTION_EDGES } from '@/lib/blocks/sectionStyle';

const text = (variant?: object) => ({ type: 'text', props: { html: '<p>T</p>' }, variant });
/** Server markup keeps `calc()`/`clamp()`, which jsdom's style parser may drop. */
const draw = (...blocks: object[]) => drawIn({}, ...blocks);
const drawIn = ({ campaign = null, native }: { campaign?: Partial<Campaign> | null; native?: string }, ...blocks: object[]) => {
  const { doc, warnings } = parseBlocksDoc({ v: 2, blocks: blocks.map((b, i) => ({ id: `b${i}`, ...b })) });
  expect(warnings).toEqual([]);
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(<MemoryRouter><CampaignContext.Provider value={campaign as Campaign}><BlockRenderer blocks={doc.blocks} nativeContent={native} /></CampaignContext.Provider></MemoryRouter>);
  return [...root.children].map((el) => ({
    el, edge: el.querySelector(':scope > svg'), below: /padding-bottom:([^;]+)/.exec(el.getAttribute('style') ?? '')?.[1] ?? '', style: el.getAttribute('style') ?? '',
  }));
};

describe('section edges', () => {
  beforeEach(() => { state.tokens = DEFAULT_TOKENS; state.off = []; });

  it.each(SECTION_EDGES.filter((e) => e !== 'none'))('%s: decorative, in the section\'s own colour, with room in the section before', (edge) => {
    const [before, after] = draw(text(), text({ background: 'primary', edge }));
    expect(before.edge).toBeNull();
    expect(before.below).toContain('var(--section-py, 4rem) + clamp(');
    expect(after.edge?.getAttribute('data-edge')).toBe(edge);
    expect(after.edge?.getAttribute('aria-hidden')).toBe('true');
    expect(after.edge?.querySelector('path')?.getAttribute('class')).toContain('fill-primary');
    expect(after.el.className).toContain('relative');
  });

  it('none is exactly the same markup as no choice', () => {
    const html = (...b: object[]) => draw(...b).map((x) => x.el.outerHTML).join('');
    expect(html(text(), text({ edge: 'none' }))).toBe(html(text(), text()));
  });

  it('the first section has no edge, also when the block before it belongs to a module that is off', () => {
    expect(draw(text({ edge: 'wave' }))[0].edge).toBeNull();
    state.off = ['courses'];
    expect(draw({ type: 'courses', props: {} }, text({ edge: 'wave' }))[0].edge).toBeNull();
  });

  it('a neighbour with the same background gets no extra room, but the edge never covers its text', () => {
    expect(draw(text(), text({ edge: 'wave' }))[0].below).toMatch(/^max\(var\(--section-py/);
    expect(draw(text({ spaceBottom: 'none' }), text({ edge: 'wave' }))[0].below).toMatch(/^clamp\(/);
    expect(draw(text({ spaceBottom: 'none' }), text({ background: 'dark', edge: 'wave' }))[0].below).toMatch(/^calc\(0px \+ clamp\(/);
  });

  it('a list that may turn out empty between the two still leaves room', () => {
    const [before] = draw(text({ spaceBottom: 'none' }), { type: 'courses', props: {} }, text({ background: 'dark', edge: 'curve' }));
    expect(before.below).toMatch(/^clamp\(/);
  });

  it('an empty section with an edge disappears entirely: the inner container is still an empty child div', () => {
    const [, list] = draw(text(), { type: 'courses', props: {}, variant: { edge: 'wave' } });
    expect(list.edge).not.toBeNull();
    expect(list.el.className).toContain('[&:has(>div:empty)]:hidden');
    expect(list.el.querySelector(':scope > div')?.childNodes).toHaveLength(0);
  });

  describe('blocks that draw their own background make room for the edge themselves', () => {
    const cases: Record<string, { props?: object; campaign?: Partial<Campaign>; native?: string }[]> = {
      hero: [{ props: { title: 'H' } }],
      imageBanner: ['center', 'left', 'box'].map((layout) => ({ props: { heading: 'H', image: 'https://x.se/a.jpg', alt: 'a', layout } })),
      pageContent: [{ native: 'The list' }],
      campaignHero: [null, 'https://x.se/a.jpg'].map((cover_image_url) => ({ campaign: { title: 'C', description: 'D', cover_image_url } })),
    };
    it('every such block type is covered here', () => {
      expect(Object.keys(cases).sort()).toEqual(Object.values(BLOCK_DEFS).filter((d) => d.sectionStyle === false).map((d) => d.type).sort());
    });
    it.each(Object.entries(cases).flatMap(([type, list]) => list.map((c, i) => [type, i, c] as const)))('%s (%i)', (type, _i, { props = {}, ...context }) => {
      const own = { type, props };
      const [withEdge] = drawIn(context, own, text({ edge: 'slant' }));
      expect(withEdge.el.innerHTML).toMatch(/padding-bottom:[^;"]*clamp\(/);
      const [without] = drawIn(context, own, text());
      expect(without.el.innerHTML).not.toContain('clamp(');
      expect(without.el.outerHTML).toBe(drawIn(context, own)[0].el.outerHTML);
    });
    it('the text on a campaign cover is lifted, and the cover grows as much', () => {
      const [{ el }] = drawIn({ campaign: cases.campaignHero[1].campaign }, { type: 'campaignHero', props: {} }, text({ edge: 'wave' }));
      const cover = el.querySelector('img')!.parentElement!;
      expect(cover.className).toContain('box-content');
      expect(cover.getAttribute('style')).toMatch(/^padding-bottom:clamp\(/);
      expect(cover.querySelector(':scope > div:last-child')!.getAttribute('style')).toMatch(/^padding-bottom:calc\(2rem \+ clamp\(/);
    });
  });

  it.each([
    ['gallery', {}], ['quotes', {}], ['imageBanner', {}], ['features', {}], ['faq', {}], ['text', {}], ['pageContent', {}],
  ])('an empty %s between the two counts as not there', (type, props) => {
    const [before] = draw(text({ spaceBottom: 'none' }), { type, props }, text({ background: 'dark', edge: 'wave' }));
    expect(before.below).toMatch(/^calc\(0px \+ clamp\(/);
    // First on the page once the empty block is gone ⇒ no edge.
    expect(draw({ type, props }, text({ edge: 'wave' }))[1].edge).toBeNull();
  });

  it('the translucent dark section of a dark theme has an opaque layer under it', () => {
    const [, dark] = draw(text(), text({ background: 'dark', edge: 'wave' }));
    expect([...dark.edge!.querySelectorAll('path')].map((p) => p.getAttribute('class'))).toEqual(['fill-background', 'fill-foreground dark:fill-black/40']);
  });

  it('can be the site\'s default, and a block can choose a straight edge', () => {
    state.tokens = { ...DEFAULT_TOKENS, sectionDefaults: { edge: 'wave' } };
    const [, a, b] = draw(text(), text(), text({ edge: 'none' }));
    expect(a.edge).not.toBeNull();
    expect(b.edge).toBeNull();
  });
});
