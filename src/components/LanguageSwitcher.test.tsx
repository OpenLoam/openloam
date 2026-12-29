import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ enabled: ['sv', 'en'] }));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: state.enabled, isLoaded: true }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', setLanguage: vi.fn() }) }));

import i18n from '@/i18n';
import { LanguageSwitcher } from './LanguageSwitcher';

describe('LanguageSwitcher', () => {
  it('is shown when the site offers more than one language', () => {
    state.enabled = ['sv', 'en'];
    render(<LanguageSwitcher />);
    expect(screen.getByRole('button')).toHaveTextContent('EN');
  });
  // No parentheses: axe drops the text in them, and then the visible code is missing from the name.
  it('has a translated name with the language code, also where the code is hidden (phones)', async () => {
    state.enabled = ['sv', 'en'];
    await i18n.changeLanguage('en');
    const { unmount } = render(<LanguageSwitcher />);
    expect(screen.getByRole('button', { name: 'Language: English, EN' })).toBeInTheDocument();
    unmount();
    await i18n.changeLanguage('sv');
    render(<LanguageSwitcher />);
    expect(screen.getByRole('button', { name: 'Språk: English, EN' })).toBeInTheDocument();
    await i18n.changeLanguage('en');
  });
  it('is hidden when there is only one', () => {
    state.enabled = ['en'];
    const { container } = render(<LanguageSwitcher />);
    expect(container).toBeEmptyDOMElement();
  });
});
