import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { allEnabled, type ModuleId } from '@/modules/settings';
import { isPathEnabled } from '@/modules/registry';

let mockEnabled = allEnabled();
vi.mock('@/hooks/useModules', () => ({
  useModules: () => ({
    enabled: mockEnabled,
    isEnabled: (id: ModuleId) => mockEnabled[id],
    isPathEnabled: (p: string) => isPathEnabled(mockEnabled, p),
    paymentsAllowed: mockEnabled.payments,
    isLoaded: true,
  }),
}));
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: 'sv', setLanguage: vi.fn() }),
}));
vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({ siteName: 'X', siteTagline: '', contactEmail: 'a@b.test', social: {} }),
}));

import { Footer } from './Footer';

const renderFooter = () => render(<MemoryRouter><Footer /></MemoryRouter>);

describe('Footer and modules', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); mockEnabled = allEnabled(); });

  it('shows all shortcuts when everything is on', () => {
    renderFooter();
    for (const name of ['Tjänster', 'Kurser', 'Blogg', 'Gemenskap', 'Kontakt']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
  });

  it('hides shortcuts to disabled modules', () => {
    mockEnabled = { ...allEnabled(), blog: false, community: false, courses: false };
    renderFooter();
    for (const name of ['Blogg', 'Gemenskap', 'Kurser']) {
      expect(screen.queryByRole('link', { name })).toBeNull();
    }
    expect(screen.getByRole('link', { name: 'Tjänster' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kontakt' })).toBeInTheDocument();
  });
});
