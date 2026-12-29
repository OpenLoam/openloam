import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

let mockLang: 'sv' | 'en' = 'sv';
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: mockLang, setLanguage: vi.fn() }),
}));

import { ContactToBuy } from './ContactToBuy';
import { contactHref } from '@/lib/contactHref';

describe('ContactToBuy', () => {
  it('links to the contact page with the item title', () => {
    expect(contactHref('sv', 'Kurs & mer')).toBe('/sv/contact?om=Kurs%20%26%20mer');
    expect(contactHref('en', 'Course')).toBe('/en/contact?om=Course');
  });

  it('renders a Kontakta button in the current language', async () => {
    mockLang = 'sv';
    await i18n.changeLanguage('sv');
    render(<MemoryRouter><ContactToBuy itemTitle="Kurs A" /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Kontakta' })).toHaveAttribute('href', '/sv/contact?om=Kurs%20A');
  });
});
