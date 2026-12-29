import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@/hooks/usePrivacyContext', () => ({ usePrivacyContext: (lang: string) => ({ lang }) }));
vi.mock('@/hooks/useTermsContext', () => ({ useTermsContext: (lang: string) => ({ lang }) }));
vi.mock('@/hooks/useAccessibilityContext', () => ({ useAccessibilityContext: (lang: string) => ({ lang }) }));
vi.mock('@/lib/privacyPolicy', () => ({ buildPrivacyHtml: (c: { lang: string }) => `<p>privacy ${c.lang}</p>` }));
vi.mock('@/lib/termsOfService', () => ({ buildTermsHtml: (c: { lang: string }) => `<p>terms ${c.lang}</p>` }));
vi.mock('@/lib/accessibilityStatement', () => ({ buildAccessibilityHtml: (c: { lang: string }) => `<p>accessibility ${c.lang}</p>` }));

import { ConvertLegalToText } from './ConvertLegalToText';

describe('ConvertLegalToText', () => {
  it('asks first and converts only on confirmation, with the chosen document in the page language', () => {
    for (const document of ['privacy', 'terms', 'accessibility'] as const) {
      const onConvert = vi.fn();
      const { unmount } = render(<ConvertLegalToText document={document} lang="en" onConvert={onConvert} />);
      fireEvent.click(screen.getByRole('button', { name: 'pages.legalConvert.button' }));
      expect(screen.getByText('pages.legalConvert.description')).toBeInTheDocument();
      expect(onConvert).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'pages.legalConvert.confirm' }));
      expect(onConvert).toHaveBeenCalledWith(`<p>${document} en</p>`);
      unmount();
    }
  });

  it('does nothing when cancelled', () => {
    const onConvert = vi.fn();
    render(<ConvertLegalToText document="privacy" lang="sv" onConvert={onConvert} />);
    fireEvent.click(screen.getByRole('button', { name: 'pages.legalConvert.button' }));
    fireEvent.click(screen.getByRole('button', { name: 'pages.legalConvert.cancel' }));
    expect(onConvert).not.toHaveBeenCalled();
  });
});
