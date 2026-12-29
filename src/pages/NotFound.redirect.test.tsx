import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import i18n from '@/i18n';

const lookup = vi.fn();
vi.mock('@/lib/blogRedirects', () => ({ lookupRedirect: (p: string) => lookup(p) }));
vi.mock('@/components/PoweredBy', () => ({ PoweredBy: () => null }));
vi.mock('@/components/PageTitle', () => ({ PageTitle: () => null }));

import NotFound from './NotFound';

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/blogg/:slug" element={<div>Inlägget</div>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </MemoryRouter>,
  );

describe('NotFound: redirects from old addresses', () => {
  beforeEach(async () => {
    lookup.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await i18n.changeLanguage('sv');
  });

  it('forwards when a redirect exists', async () => {
    lookup.mockResolvedValue('/blogg/ett');
    renderAt('/2019/05/ett/');
    expect(await screen.findByText('Inlägget')).toBeInTheDocument();
    expect(lookup).toHaveBeenCalledWith('/2019/05/ett/');
  });

  it('shows 404 when none exists', async () => {
    lookup.mockResolvedValue(null);
    renderAt('/finns-inte');
    expect(await screen.findByRole('heading')).toBeInTheDocument();
  });
});
