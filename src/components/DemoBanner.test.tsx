import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@/i18n';
import i18n from '@/i18n';

const flag = vi.hoisted(() => ({ on: false }));
vi.mock('@/config/site', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/config/site')>();
  return {
    siteConfig: new Proxy(orig.siteConfig, {
      get: (target, key) => (key === 'demoMode' ? flag.on : Reflect.get(target, key)),
    }),
  };
});

import { DemoBanner } from './DemoBanner';

afterEach(() => {
  flag.on = false;
});

describe('DemoBanner', () => {
  it('renders nothing without demo mode', () => {
    const { container } = render(<DemoBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the text in Swedish and English in demo mode', async () => {
    flag.on = true;
    await i18n.changeLanguage('sv');
    const { unmount } = render(<DemoBanner />);
    expect(screen.getByRole('status')).toHaveTextContent('demosajt');
    unmount();
    await i18n.changeLanguage('en');
    render(<DemoBanner />);
    expect(screen.getByRole('status')).toHaveTextContent('demo site');
    await i18n.changeLanguage('sv');
  });
});
