import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import i18n from '@/i18n';

vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: 'sv', setLanguage: vi.fn() }),
}));
vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({ contactEmail: 'hej@x.test', ownerName: 'X', siteName: 'X', social: {}, bookingUrl: '' }),
}));
// No block version of the page ⇒ the built-in look (tested separately in SystemPage.test.tsx).
vi.mock('@/hooks/useSystemPage', () => ({ useSystemPage: () => ({ page: null, isLoading: false }), SYSTEM_PAGES_QUERY_KEY: 'system-pages' }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/PageHero', () => ({ PageHero: () => null }));
const pageContent = vi.hoisted(() => ({ data: {} as Record<string, string> }));
vi.mock('@/hooks/usePageContent', () => ({ usePageContent: () => pageContent }));

import Contact from './Contact';

const renderAt = (url: string) => render(
  <HelmetProvider><MemoryRouter initialEntries={[url]}><Contact /></MemoryRouter></HelmetProvider>,
);

describe('The contact page\'s texts', () => {
  it.each([['sv', 'E-post och telefon'], ['en', 'Email and phone']])('%s', async (language, heading) => {
    await i18n.changeLanguage(language);
    renderAt('/kontakt');
    expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
  });
});

describe('The contact page and the Kontakta button', () => {
  it('prefills the email subject from ?om=', async () => {
    await i18n.changeLanguage('sv');
    renderAt('/kontakt?om=Kurs%20A');
    const link = screen.getByRole('link', { name: /hej@x\.test/ });
    expect(link).toHaveAttribute('href', 'mailto:hej@x.test?subject=Om%3A%20Kurs%20A');
  });

  it('plain email link without ?om=', async () => {
    await i18n.changeLanguage('sv');
    renderAt('/kontakt');
    expect(screen.getByRole('link', { name: /hej@x\.test/ })).toHaveAttribute('href', 'mailto:hej@x.test');
  });

  it('neutral email text, or the installation\'s own from site_content', async () => {
    await i18n.changeLanguage('sv');
    pageContent.data = {};
    const { unmount } = renderAt('/kontakt');
    expect(screen.getByText('Om du har frågor, eller om ingen av tiderna ovan passar dig.')).toBeInTheDocument();
    unmount();
    pageContent.data = { emailIntro: 'Skriv till mig om IRL-sessioner.' };
    renderAt('/kontakt');
    expect(screen.getByText('Skriv till mig om IRL-sessioner.')).toBeInTheDocument();
    pageContent.data = {};
  });
});
