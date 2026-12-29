import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@/i18n';
import i18n from '@/i18n';

const flag = vi.hoisted(() => ({ show: true }));
vi.mock('@/config/site', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/config/site')>();
  return {
    siteConfig: new Proxy(orig.siteConfig, {
      get: (target, key) => (key === 'showPoweredBy' ? flag.show : Reflect.get(target, key)),
    }),
  };
});

import { siteConfig } from '@/config/site';
import { PoweredBy } from './PoweredBy';

afterEach(() => {
  flag.show = true;
});

describe('PoweredBy', () => {
  it('shows the source code link with URL from siteConfig and safe rel', async () => {
    await i18n.changeLanguage('sv');
    const { container } = render(<MemoryRouter><PoweredBy /></MemoryRouter>);
    const link = screen.getByRole('link', { name: 'Källkod' });
    expect(link).toHaveAttribute('href', siteConfig.sourceUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(container).toHaveTextContent('Drivs med OpenLoam · Källkod · Licens');
    expect(screen.getByRole('link', { name: 'Licens' })).toHaveAttribute('href', '/sv/license');
  });

  it('follows the language', async () => {
    await i18n.changeLanguage('en');
    const { container } = render(<MemoryRouter><PoweredBy /></MemoryRouter>);
    expect(container).toHaveTextContent('Powered by OpenLoam · Source code · License');
    await i18n.changeLanguage('sv');
  });

  it('renders nothing when showPoweredBy is off (before the release)', () => {
    flag.show = false;
    const { container } = render(<PoweredBy className="container py-8" />);
    expect(container).toBeEmptyDOMElement();
  });
});
