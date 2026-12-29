import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => false, isPathEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'sv', setLanguage: async () => {} }) }));

import { BlockRenderer } from './BlockRenderer';
import { parseBlocksDoc } from '@/lib/blocks/parse';
import { buildSystemTemplate } from '@/lib/blocks/systemTemplates';
import type { SystemPageKey } from '@/lib/blocks/systemPages';

/**
 * The snapshots were made with the older code (every field stored, no central defaults).
 * With an untouched theme, stored pages must look exactly the same. If one of them differs, the
 * published pages have changed: do not just update the snapshot.
 */
const html = (doc: unknown) => {
  const { container } = render(
    <MemoryRouter><BlockRenderer blocks={parseBlocksDoc(doc).doc.blocks} /></MemoryRouter>,
  );
  // `dark:` classes never apply to a light theme.
  return container.innerHTML.replace(/ dark:[^\s"]+/g, '');
};

const full = { background: 'default', width: 'normal', spaceTop: 'md', spaceBottom: 'md', align: 'left' };
const items = [{ icon: 'CheckCircle', title: 'A', text: 'a' }, { icon: 'Star', title: 'B', text: 'b' }];
const qa = [{ question: 'Q', answer: 'A' }];

describe('format 1 pages look the same as before the "Standard" choice', () => {
  const variants: Record<string, unknown>[] = [
    full,
    ...['muted', 'primary', 'dark'].map((background) => ({ ...full, background })),
    ...['narrow', 'wide', 'full'].map((width) => ({ ...full, width })),
    ...['none', 'sm', 'lg'].map((s) => ({ ...full, spaceTop: s, spaceBottom: s === 'lg' ? 'none' : 'lg' })),
    { ...full, align: 'center' },
    { background: 'muted' },
    {},
  ];
  it('text sections with every section style, and without one', () => {
    expect(html({ v: 1, blocks: [
      { id: 'x', type: 'text', props: { html: '<p>T</p>' } },
      ...variants.map((variant, i) => ({ id: `t${i}`, type: 'text', props: { html: '<p>T</p>' }, variant })),
    ] })).toMatchSnapshot();
  });

  it('blocks with design choices, on a light and a dark background', () => {
    const blocks = [undefined, { ...full, background: 'dark' }].flatMap((variant, n) => [
      { type: 'hero', props: { title: 'H' } },
      { type: 'hero', props: { title: 'H', align: 'center', size: 'normal' } },
      { type: 'hero', props: { title: 'H', align: 'left', size: 'large' } },
      { type: 'features', props: { heading: 'F', items } },
      { type: 'features', props: { items, style: 'cards' } },
      { type: 'features', props: { items, style: 'plain' } },
      { type: 'cta', props: { heading: 'C', buttonLabel: 'Go', buttonHref: '/kontakt' } },
      { type: 'cta', props: { heading: 'C', buttonLabel: 'Go', buttonHref: '/kontakt', style: 'button' } },
      { type: 'cta', props: { heading: 'C', buttonLabel: 'Go', buttonHref: '/kontakt', style: 'banner' } },
      { type: 'faq', props: { items: qa } },
      { type: 'faq', props: { items: qa, style: 'accordion' } },
      { type: 'faq', props: { items: qa, style: 'list' } },
    ].map((b, i) => ({ id: `b${n}-${i}`, ...b, ...(variant ? { variant } : {}) })));
    expect(html({ v: 1, blocks })).toMatchSnapshot();
  });

  it('the system page templates', () => {
    for (const key of ['start', 'tjanster', 'kurser', 'blogg', 'gemenskap', 'om', 'kontakt'] as SystemPageKey[]) {
      const doc = buildSystemTemplate({
        key, lang: 'sv', content: {}, tokens: DEFAULT_TOKENS, ownerName: 'Anna', isEnabled: () => true,
      });
      expect(html(JSON.parse(JSON.stringify(doc))), key).toMatchSnapshot(key);
    }
  });
});
