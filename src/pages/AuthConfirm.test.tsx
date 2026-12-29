import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import i18n from '@/i18n';

const verifyOtp = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { verifyOtp: (a: unknown) => verifyOtp(a) } } }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/PageTitle', () => ({ PageTitle: () => null }));

import AuthConfirm from './AuthConfirm';

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname}</div>;
}

const renderAt = (url: string) => {
  window.history.replaceState(null, '', url);
  return render(
  <MemoryRouter initialEntries={[url]}>
    <Routes>
      <Route path="/auth/confirm" element={<AuthConfirm />} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>,
  );
};

describe('AuthConfirm', () => {
  beforeEach(async () => {
    verifyOtp.mockReset();
    sessionStorage.clear();
    await i18n.changeLanguage('sv');
  });

  it('does not call verifyOtp until the user has clicked', async () => {
    verifyOtp.mockResolvedValue({ error: null });
    renderAt('/auth/confirm?token_hash=abc&type=signup');
    expect(screen.getByRole('button', { name: 'Bekräfta mitt konto' })).toBeInTheDocument();
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it('verifies on click and goes to next', async () => {
    verifyOtp.mockResolvedValue({ error: null });
    renderAt('/auth/confirm?token_hash=abc&type=signup&next=/app/profil');
    fireEvent.click(screen.getByRole('button', { name: 'Bekräfta mitt konto' }));
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'abc', type: 'signup' });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/app/profil'));
  });

  it('recovery goes to the new password page, an external next is ignored', async () => {
    verifyOtp.mockResolvedValue({ error: null });
    renderAt('/auth/confirm?token_hash=abc&type=recovery&next=https://evil.example');
    fireEvent.click(screen.getByRole('button', { name: 'Fortsätt' }));
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'abc', type: 'recovery' });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/nytt-losenord'));
  });

  it('shows an error box with guidance when the link has expired', async () => {
    verifyOtp.mockResolvedValue({ error: { message: 'Token has expired or is invalid' } });
    renderAt('/auth/confirm?token_hash=abc&type=signup');
    fireEvent.click(screen.getByRole('button', { name: 'Bekräfta mitt konto' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Länken fungerar inte');
    expect(screen.getByRole('link', { name: 'Gå till inloggning' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Skicka nytt bekräftelsemejl' })).toHaveAttribute('href', '/signup');
  });

  it('a recovery error offers a new reset link', async () => {
    verifyOtp.mockResolvedValue({ error: { message: 'expired' } });
    renderAt('/auth/confirm?token_hash=abc&type=recovery');
    fireEvent.click(screen.getByRole('button', { name: 'Fortsätt' }));
    expect(await screen.findByRole('link', { name: 'Skicka ny återställningslänk' })).toHaveAttribute('href', '/glomt-losenord');
  });

  it('removes the token from the address bar and still verifies with it', () => {
    verifyOtp.mockResolvedValue({ error: null });
    window.history.replaceState(null, '', '/auth/confirm?token_hash=abc&type=signup');
    render(
      <MemoryRouter initialEntries={['/auth/confirm?token_hash=abc&type=signup']}>
        <Routes><Route path="/auth/confirm" element={<AuthConfirm />} /></Routes>
      </MemoryRouter>,
    );
    expect(window.location.search).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Bekräfta mitt konto' }));
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'abc', type: 'signup' });
  });

  it('invalid parameters give the error box without a call', () => {
    renderAt('/auth/confirm?type=signup');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it('also works when the page is remounted after the token has been removed from the address bar', async () => {
    verifyOtp.mockResolvedValue({ error: null });
    const first = renderAt('/auth/confirm?token_hash=abc&type=signup');
    expect(window.location.search).toBe('');
    first.unmount();
    // Second mount: the address now lacks the token (as when SiteLockGate redraws).
    render(
      <MemoryRouter initialEntries={['/auth/confirm']}>
        <Routes>
          <Route path="/auth/confirm" element={<AuthConfirm />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bekräfta mitt konto' }));
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'abc', type: 'signup' });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/app'));
    expect(sessionStorage.getItem('auth_confirm_params')).toBeNull();
  });
});
