import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { DEFAULT_SITE_LOCK, PREVIEW_TOKEN_STORAGE_KEY, hashToken, type SiteLock } from '@/lib/siteLock';

let mockLock: SiteLock | null = null;
let mockCached: boolean | null = null;
let mockAdmin = false;
let mockInstructor = false;

vi.mock('@/hooks/useSiteLock', () => ({
  useSiteLock: () => ({ lock: mockLock, cachedEnabled: mockCached }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    isAdmin: mockAdmin, isInstructor: mockInstructor, canManageCourses: mockAdmin || mockInstructor, loading: false,
  }),
}));
vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({ siteName: 'Sajt', logoUrl: '', contactEmail: '' }),
}));

import i18n from '@/i18n';
import { SiteLockGate } from './SiteLockGate';

function renderAt(path: string) {
  return render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        <SiteLockGate>
          <Routes>
            <Route path="/" element={<p>Riktig startsida</p>} />
            <Route path="/kurser" element={<p>Kurser</p>} />
            <Route path="/login" element={<p>Logga in</p>} />
            <Route path="/signup" element={<p>Skapa konto</p>} />
          </Routes>
        </SiteLockGate>
      </MemoryRouter>
    </HelmetProvider>,
  );
}

const locked: SiteLock = { ...DEFAULT_SITE_LOCK, enabled: true, title: 'Tillfälligt stängt' };

beforeEach(async () => {
  await i18n.changeLanguage('sv');
  mockLock = null;
  mockCached = null;
  mockAdmin = false;
  mockInstructor = false;
  localStorage.clear();
});

describe('SiteLockGate', () => {
  it('shows the site as usual when the lock is off', () => {
    mockLock = DEFAULT_SITE_LOCK;
    renderAt('/kurser');
    expect(screen.getByText('Kurser')).toBeInTheDocument();
  });

  it('renders nothing until the state is known (no content flash)', () => {
    renderAt('/');
    expect(screen.queryByText('Riktig startsida')).toBeNull();
  });

  it('shows temporary start page and redirects other pages when locked', async () => {
    mockLock = locked;
    renderAt('/kurser');
    expect(await screen.findByText('Tillfälligt stängt')).toBeInTheDocument();
    expect(screen.queryByText('Kurser')).toBeNull();
  });

  it('without a text of its own the page has the standard text in the visitor\'s language', async () => {
    mockLock = { ...DEFAULT_SITE_LOCK, enabled: true };
    const { unmount } = renderAt('/');
    expect(await screen.findByText('Snart är vi tillbaka')).toBeInTheDocument();
    expect(screen.getByText('Sajten får en uppdatering just nu. Välkommen tillbaka om en liten stund!')).toBeInTheDocument();
    unmount();
    await i18n.changeLanguage('en');
    renderAt('/');
    expect(await screen.findByText('We will be back soon')).toBeInTheDocument();
  });

  it('lets allowed pages through when locked', () => {
    mockLock = locked;
    renderAt('/login');
    expect(screen.getByText('Logga in')).toBeInTheDocument();
  });

  it('admin sees the site with a preview banner', async () => {
    mockLock = locked;
    mockAdmin = true;
    renderAt('/kurser');
    expect(await screen.findByText('Kurser')).toBeInTheDocument();
    expect(screen.getByText(/Förhandsvisning/)).toBeInTheDocument();
  });

  it('instructors are let through like admin', async () => {
    mockLock = locked;
    mockInstructor = true;
    renderAt('/kurser');
    expect(await screen.findByText('Kurser')).toBeInTheDocument();
    expect(screen.getByText(/Förhandsvisning/)).toBeInTheDocument();
  });

  it('valid preview token gives access, invalid one is cleared', async () => {
    mockLock = { ...locked, previews: [{ id: '1', label: 'x', hash: await hashToken('hemlig'), createdAt: '', expiresAt: null }] };
    localStorage.setItem(PREVIEW_TOKEN_STORAGE_KEY, 'hemlig');
    const { unmount } = renderAt('/kurser');
    expect(await screen.findByText('Kurser')).toBeInTheDocument();
    unmount();

    localStorage.setItem(PREVIEW_TOKEN_STORAGE_KEY, 'fel');
    renderAt('/kurser');
    expect(await screen.findByText('Tillfälligt stängt')).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem(PREVIEW_TOKEN_STORAGE_KEY)).toBeNull());
  });

  it('sign-up: closed when locked, open with a valid preview link', async () => {
    mockLock = { ...locked, previews: [{ id: '1', label: 'x', hash: await hashToken('hemlig'), createdAt: '', expiresAt: null }] };
    const { unmount } = renderAt('/signup');
    expect(await screen.findByText('Tillfälligt stängt')).toBeInTheDocument();
    unmount();

    localStorage.setItem(PREVIEW_TOKEN_STORAGE_KEY, 'hemlig');
    renderAt('/signup');
    expect(await screen.findByText('Skapa konto')).toBeInTheDocument();
  });

  it('does not remount the page when the state loads after a cached "open", whether the site is open or closed (token in /auth/confirm)', () => {
    let mounts = 0;
    function Counter() {
      useEffect(() => { mounts++; }, []);
      return <p>Bekräfta</p>;
    }
    const tree = () => (
      <HelmetProvider>
        <MemoryRouter initialEntries={['/auth/confirm']}>
          <SiteLockGate>
            <Routes><Route path="/auth/confirm" element={<Counter />} /></Routes>
          </SiteLockGate>
        </MemoryRouter>
      </HelmetProvider>
    );
    for (const fresh of [DEFAULT_SITE_LOCK, locked]) { // fresh data: still open, or now closed
      mounts = 0;
      mockLock = null;
      mockCached = false; // the site was open at the previous visit
      const { rerender, unmount } = render(tree());
      expect(screen.getByText('Bekräfta')).toBeInTheDocument();
      mockLock = fresh;
      rerender(tree());
      expect(screen.getByText('Bekräfta')).toBeInTheDocument();
      expect(mounts).toBe(1);
      unmount();
    }
  });
});
