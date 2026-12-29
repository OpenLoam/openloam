import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/components/PrivacyPolicyContent', () => ({
  PrivacyTemplateBody: ({ lang }: { lang?: string }) => <p>privacy:{lang ?? 'visitor'}</p>,
}));
vi.mock('@/components/TermsTemplateBody', () => ({
  TermsTemplateBody: ({ lang }: { lang?: string }) => <p>terms:{lang ?? 'visitor'}</p>,
}));
vi.mock('@/components/AccessibilityTemplateBody', () => ({
  AccessibilityTemplateBody: ({ lang }: { lang?: string }) => <p>accessibility:{lang ?? 'visitor'}</p>,
}));

import { LegalTextBlock } from './LegalTextBlock';
import { BlockPageContext } from './context';
import { blockDefaults } from '@/lib/blocks/defs';

const common = { tone: 'light' as const, isFirst: false, headerTransparent: false };

describe('LegalTextBlock', () => {
  it('shows the chosen live template in the visitor\'s language', () => {
    for (const document of ['privacy', 'terms', 'accessibility'] as const) {
      const { unmount } = render(<LegalTextBlock props={{ document }} {...common} />);
      expect(screen.getByText(`${document}:visitor`)).toBeInTheDocument();
      unmount();
    }
  });

  it('uses the page language when the editor knows it', () => {
    render(
      <BlockPageContext.Provider value={{ preview: true, lang: 'en' }}>
        <LegalTextBlock props={{ document: 'terms' }} {...common} />
      </BlockPageContext.Provider>,
    );
    expect(screen.getByText('terms:en')).toBeInTheDocument();
  });

  it('defaults to the privacy policy', () => {
    expect(blockDefaults('legalText')).toEqual({ document: 'privacy' });
  });
});
