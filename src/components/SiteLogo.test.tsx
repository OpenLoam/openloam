import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ ownerName: 'Owner', logoUrl: '', siteName: '', isLoaded: true }) }));
vi.mock('@/hooks/useSiteName', () => ({ useSiteName: () => ({ siteName: 'My site' }) }));

import { SiteLogo } from './SiteLogo';

const show = (logoUrl: string) => {
  cleanup();
  render(<SiteLogo heightClass="h-[60px]" content={{ logoUrl, siteName: 'My site', isLoaded: true }} />);
  return screen.getByRole('img') as HTMLImageElement;
};
const load = (img: HTMLImageElement, width: number, height: number) => {
  Object.defineProperty(img, 'naturalWidth', { value: width });
  Object.defineProperty(img, 'naturalHeight', { value: height });
  fireEvent.load(img);
};

afterEach(cleanup);

describe('SiteLogo', () => {
  it('reserves the width of a logo that has loaded before, so the header is measured with it', () => {
    const first = show('https://example.org/logo.png');
    expect(first.hasAttribute('width')).toBe(false);
    load(first, 400, 100);

    const next = show('https://example.org/logo.png');
    expect([next.getAttribute('width'), next.getAttribute('height')]).toEqual(['400', '100']);
  });

  it('does not reuse the size for another logo', () => {
    load(show('https://example.org/a.png'), 400, 100);
    expect(show('https://example.org/b.png').hasAttribute('width')).toBe(false);
  });

  it('ignores an image that reports no size', () => {
    load(show('https://example.org/no-size.svg'), 0, 0);
    expect(show('https://example.org/no-size.svg').hasAttribute('width')).toBe(false);
  });
});
