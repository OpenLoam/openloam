import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { allEnabled, type ModuleId } from '@/modules/settings';
import { DEFAULT_NAVIGATION, type Navigation } from '@/lib/navigation';

let mockEnabled = allEnabled();
vi.mock('@/hooks/useModules', () => ({
  useModules: () => ({ enabled: mockEnabled, isEnabled: (id: ModuleId) => mockEnabled[id], isPathEnabled: () => true, paymentsAllowed: true, isLoaded: true }),
}));
let mockNav: Navigation = DEFAULT_NAVIGATION;
vi.mock('@/hooks/useMenuPages', () => ({ useMenuPages: () => ({ pages: {}, isLoaded: false, isSettled: true }) }));
vi.mock('@/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigation: mockNav, isLoaded: true }),
}));
let mockUser: { email: string } | null = null;
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser, isAdmin: false, canManageCourses: false, signOut: vi.fn() }),
}));
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: 'sv', setLanguage: vi.fn() }),
}));
vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({ logoUrl: '', ownerName: 'X', siteName: 'X', navCtaEnabled: false, navCtaLabels: {}, isLoaded: true }),
}));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['sv', 'en'] }) }));
vi.mock('@/hooks/useDesignTokens', async () => {
  const { DEFAULT_TOKENS } = await import('@/lib/designTokens');
  return { useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) };
});
vi.mock('@/components/LanguageSwitcher', () => ({ LanguageSwitcher: () => <button>Språk</button> }));

import { Navbar } from './Navbar';

const renderNav = () => render(<MemoryRouter><Navbar /></MemoryRouter>);

describe('Navbar and modules', () => {
  afterEach(() => { window.innerWidth = 1024; });
  it('shows all module menu items when everything is on', async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    mockNav = DEFAULT_NAVIGATION;
    renderNav();
    for (const name of ['Tjänster', 'Kurser', 'Blogg', 'Gemenskap']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
  });

  it('hides menu items for disabled modules but keeps the rest', async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = { ...allEnabled(), blog: false, community: false };
    mockNav = DEFAULT_NAVIGATION;
    renderNav();
    expect(screen.queryByRole('link', { name: 'Blogg' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Gemenskap' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Kurser' })).toBeInTheDocument();
  });

  it('shows saved menu: custom labels, external link in new tab, unsafe links hidden', async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    mockNav = {
      v: 1,
      items: [
        { type: 'page', target: 'about', label: { sv: 'Om oss', en: '' } },
        { type: 'external', target: 'https://example.com', label: { sv: 'Butik', en: '' } },
        { type: 'external', target: 'javascript:alert(1)', label: { sv: 'Ond', en: '' } },
      ],
    };
    renderNav();
    expect(screen.getByRole('link', { name: 'Om oss' })).toHaveAttribute('href', '/sv/about');
    const ext = screen.getByRole('link', { name: 'Butik' });
    expect(ext).toHaveAttribute('href', 'https://example.com');
    expect(ext).toHaveAttribute('target', '_blank');
    expect(screen.queryByRole('link', { name: 'Ond' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Kurser' })).toBeNull();
  });

  it('a menu item with sub-items is not repeated as a sub-item (mobile menu)', async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    mockNav = {
      v: 1,
      items: [{
        type: 'module', target: 'courses', label: { sv: 'Utbud', en: '' },
        children: [{ type: 'module', target: 'services', label: { sv: '', en: '' } }],
      }],
    };
    window.innerWidth = 500;
    renderNav();
    fireEvent.click(screen.getByRole('button', { name: 'Öppna menyn' }));
    // The heading is not a link, and the sub-item exists as a link.
    expect(screen.getByText('Utbud', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Utbud' })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Tjänster' }).length).toBeGreaterThan(0);
  });

  it('the links scroll in the opened menu, and the language and the login stay outside the scrolling part', async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    mockNav = DEFAULT_NAVIGATION;
    window.innerWidth = 500;
    renderNav();
    fireEvent.click(screen.getByRole('button', { name: 'Öppna menyn' }));
    const scrolling = screen.getByRole('link', { name: 'Kurser' }).closest('.overflow-y-auto');
    expect(scrolling).not.toBeNull();
    for (const name of ['Språk', 'Logga in']) expect(scrolling).not.toContainElement(screen.getByRole('button', { name }));
  });

  it('marks the current page with aria-current', async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    mockNav = DEFAULT_NAVIGATION;
    render(<MemoryRouter initialEntries={['/sv/courses/grund']}><Navbar /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Kurser' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Blogg' })).not.toHaveAttribute('aria-current');
  });

  it('shows the email address only inside the account menu', async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    mockNav = DEFAULT_NAVIGATION;
    mockUser = { email: 'kim@example.com' };
    renderNav();
    expect(screen.queryByText('kim@example.com')).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Konto' }), { key: 'Enter' });
    expect(await screen.findByText('kim@example.com')).toBeInTheDocument();
    mockUser = null;
  });
});
