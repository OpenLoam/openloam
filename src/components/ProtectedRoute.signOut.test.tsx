import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

type Listener = (event: string, session: unknown) => void;
const auth = vi.hoisted(() => ({ session: null as unknown, listener: null as null | ((event: string, session: unknown) => void), signOut: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => {
  const q = { select: () => q, eq: () => q, single: async () => ({ data: { is_admin: true, is_instructor: false } }) };
  return {
    supabase: {
      from: () => q,
      rpc: async () => ({ data: { is_admin: true, is_instructor: false, code_needed: false }, error: null }),
      auth: {
        getSession: async () => ({ data: { session: auth.session } }),
        onAuthStateChange: (cb: Listener) => { auth.listener = cb; return { data: { subscription: { unsubscribe: () => {} } } }; },
        signOut: auth.signOut,
      },
    },
  };
});

vi.mock('@/components/PageLoading', () => ({ PageLoading: () => null }));

import { AuthProvider } from '@/contexts/AuthContext';
import { useAuth } from '@/hooks/useAuth';
import { ProtectedRoute } from './ProtectedRoute';

const SESSION = { user: { id: 'u1' } };

function AdminPage() {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  // The same steps as the header's "Log out".
  return <button onClick={async () => { await signOut(); navigate('/'); }}>Log out</button>;
}
const visited: string[] = [];
function Where() {
  const { pathname } = useLocation();
  if (visited.at(-1) !== pathname) visited.push(pathname);
  const navigate = useNavigate();
  return <><p data-testid="path">{pathname}</p><button onClick={() => navigate('/admin')}>To admin</button></>;
}
const path = () => screen.getByTestId('path').textContent;

async function open(session: unknown) {
  auth.session = session;
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/admin']}>
        <Where />
        <Routes>
          <Route path="/admin" element={<ProtectedRoute requireAdmin><AdminPage /></ProtectedRoute>} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  if (session) await screen.findByText('Log out');
}

describe('leaving a protected page', () => {
  beforeEach(() => {
    visited.length = 0;
    // Like supabase-js: the listeners hear about it before signOut() is done.
    auth.signOut.mockReset().mockImplementation(async () => {
      auth.listener!('SIGNED_OUT', null);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { error: null };
    });
  });

  it('signing out leads to the start page, never by way of the login page', async () => {
    await open(SESSION);
    fireEvent.click(screen.getByText('Log out'));
    await waitFor(() => expect(path()).toBe('/'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(visited).toEqual(['/admin', '/']);
  });

  it('an expired session leads to the login page', async () => {
    await open(SESSION);
    act(() => auth.listener!('SIGNED_OUT', null));
    await waitFor(() => expect(path()).toBe('/login'));
  });

  it('a protected address without being signed in leads to the login page', async () => {
    await open(null);
    await waitFor(() => expect(path()).toBe('/login'));
  });

  it('after signing out, going back to admin asks for a login', async () => {
    await open(SESSION);
    fireEvent.click(screen.getByText('Log out'));
    await waitFor(() => expect(path()).toBe('/'));
    fireEvent.click(screen.getByText('To admin'));
    await waitFor(() => expect(path()).toBe('/login'));
  });
});
