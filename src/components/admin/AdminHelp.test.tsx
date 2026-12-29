import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import i18n from '@/i18n';

const cfg = vi.hoisted(() => ({ helpBaseUrl: '', supportEmail: '', url: 'https://min.sajt.se' }));
vi.mock('@/config/site', () => ({ siteConfig: cfg }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'sv' }) }));

import { AdminHelp } from './AdminHelp';

describe('AdminHelp', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    cfg.helpBaseUrl = '';
    cfg.supportEmail = '';
  });

  it('draws nothing without configuration', () => {
    const { container } = render(<AdminHelp tab="kurser" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows "?" that opens in a new tab when the base URL exists', () => {
    cfg.helpBaseUrl = 'https://help.example.com';
    render(<AdminHelp tab="kurser" />);
    const link = screen.getByRole('link', { name: /Hjälp om Kurser/ });
    expect(link).toHaveAttribute('href', 'https://help.example.com/sv/create-course');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByText('Kontakta support')).toBeNull();
  });

  it('no "?" for a tab without a help page, but the support link is shown', () => {
    cfg.helpBaseUrl = 'https://help.example.com';
    cfg.supportEmail = 'support@example.com';
    render(<AdminHelp tab="omdomen" />);
    expect(screen.queryByRole('link', { name: /Hjälp om/ })).toBeNull();
    expect(screen.getByText('Kontakta support').closest('a')!.getAttribute('href')).toMatch(/^mailto:support@example\.com\?/);
  });
});
