import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/contexts/AuthContext';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { TwoStepLogin } from '@/components/TwoStepLogin';
import i18n from '@/i18n';
import { fetchAccess } from '@/lib/access';
import NewPassword from '@/pages/NewPassword';

type Answer = { data: unknown; error: { code?: string } | null };
const server = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: unknown) => void),
  session: null as unknown,
  rpc: vi.fn(), single: vi.fn(), updateUser: vi.fn(), signOut: vi.fn(), refreshSession: vi.fn(),
  mfa: { listFactors: vi.fn(), enroll: vi.fn(), unenroll: vi.fn(), challengeAndVerify: vi.fn() },
}));
vi.mock('@/integrations/supabase/client', () => {
  const q = { select: () => q, eq: () => q, single: server.single };
  return { supabase: {
    from: () => q, rpc: server.rpc,
    auth: {
      mfa: server.mfa, updateUser: server.updateUser, signOut: server.signOut, refreshSession: server.refreshSession,
      getSession: async () => ({ data: { session: server.session } }),
      onAuthStateChange: (cb: typeof server.listener) => { server.listener = cb; return { data: { subscription: { unsubscribe: () => {} } } }; },
    },
  } };
});
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/PageLoading', () => ({ PageLoading: () => <p>Loading</p> }));
vi.mock('@/components/PoweredBy', () => ({ PoweredBy: () => null }));
vi.mock('@/hooks/useSiteName', () => ({ useSiteName: () => ({ siteName: 'My site', siteTagline: '' }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));

const access = (is_admin: boolean, is_instructor: boolean, code_needed: boolean, more: Record<string, boolean> = {}): Answer => ({ data: { is_admin, is_instructor, code_needed, ...more }, error: null });
const factor = (id: string, name: string, status = 'verified') => ({ id, friendly_name: name, factor_type: 'totp', status, created_at: `2027-01-0${id.length}T00:00:00Z` });
const factors = (...all: ReturnType<typeof factor>[]) => server.mfa.listFactors.mockResolvedValue({ data: { all, totp: all.filter((f) => f.status === 'verified') }, error: null });
const session = (...verified: ReturnType<typeof factor>[]) => ({ user: { id: 'u1', email: 'a@example.com', factors: verified } });

const show = (ui: JSX.Element) => render(
  <HelmetProvider><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthProvider><MemoryRouter initialEntries={['/admin']}><Routes>
      <Route path="/admin" element={ui} /><Route path="*" element={<p>Elsewhere</p>} />
    </Routes></MemoryRouter></AuthProvider>
  </QueryClientProvider></HelmetProvider>,
);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(async () => {
  await i18n.changeLanguage('en');
  server.session = session();
  server.rpc.mockResolvedValue(access(true, false, false));
  server.signOut.mockResolvedValue({ error: null });
  server.refreshSession.mockResolvedValue({ error: null });
  server.mfa.unenroll.mockResolvedValue({ error: null });
  factors();
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('the code after the password', () => {
  const admin = <ProtectedRoute requireAdmin><p>Secret</p></ProtectedRoute>;
  beforeEach(() => { server.rpc.mockResolvedValue(access(false, false, true)); factors(factor('a', 'Phone')); });

  it('comes before the page, and the page appears once it is right', async () => {
    show(admin);
    await screen.findByRole('heading', { name: 'Enter your code' });
    expect(screen.queryByText('Secret')).toBeNull();
    server.mfa.challengeAndVerify.mockImplementation(async () => {
      server.rpc.mockResolvedValue(access(true, false, false));
      server.listener!('MFA_CHALLENGE_VERIFIED', session());
      return { error: null };
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
    type('Code from the app', '123 456');
    press('Continue');
    await screen.findByText('Secret');
    expect(server.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'a', code: '123456' });
  });

  it('a wrong code is explained at the field, and nothing is let through', async () => {
    server.mfa.challengeAndVerify.mockResolvedValue({ error: { code: 'mfa_verification_failed', status: 422 } });
    show(admin);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
    type('Code from the app', '000000');
    press('Continue');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right');
    await waitFor(() => expect(screen.getByLabelText('Code from the app')).toHaveFocus());
    expect(screen.queryByText('Secret')).toBeNull();
  });

  it('asks which one when there are several', async () => {
    factors(factor('a', 'Phone'), factor('bb', 'Laptop'));
    server.mfa.challengeAndVerify.mockResolvedValue({ error: { code: 'x', status: 500 } });
    show(admin);
    fireEvent.click(await screen.findByRole('button', { name: 'Laptop' }));
    expect(screen.getByRole('button', { name: 'Laptop' })).toHaveAttribute('aria-pressed', 'true');
    type('Code from the app', '123456');
    press('Continue');
    await waitFor(() => expect(server.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'bb', code: '123456' }));
  });

  it('is asked for before the password can be changed with the link from the email', async () => {
    show(<NewPassword />);
    await screen.findByRole('heading', { name: 'Enter your code' });
    expect(screen.queryByLabelText('New password')).toBeNull();
  });

  it('an older answer never replaces a newer one', async () => {
    let old!: (a: Answer) => void;
    server.rpc.mockReturnValueOnce(new Promise<Answer>((resolve) => { old = resolve; }));
    server.rpc.mockResolvedValue(access(true, false, false));
    show(admin);
    await waitFor(() => expect(server.rpc).toHaveBeenCalledTimes(1));
    act(() => server.listener!('MFA_CHALLENGE_VERIFIED', session()));
    await screen.findByText('Secret');
    await act(async () => { old(access(false, false, true)); });
    expect(screen.getByText('Secret')).toBeInTheDocument();
  });
});

describe('what the session may do', () => {
  it('before the migration the roles in the profile decide, and two-step login is not offered', async () => {
    server.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    server.single.mockResolvedValue({ data: { is_admin: true, is_instructor: false } });
    expect(await fetchAccess('u1')).toEqual({ isAdmin: true, isInstructor: false, codeNeeded: false, setupNeeded: false, twoStepRequired: false, twoStepAvailable: false });
  });
  it('any other error gives no rights', async () => {
    server.rpc.mockResolvedValue({ data: null, error: { code: '500' } });
    server.single.mockResolvedValue({ data: { is_admin: true, is_instructor: true } });
    expect(await fetchAccess('u1')).toMatchObject({ isAdmin: false, isInstructor: false });
  });
});

describe('when the role requires it', () => {
  it('somebody without an authenticator sets one up before the page is shown', async () => {
    server.rpc.mockResolvedValue(access(false, false, false, { setup_needed: true, required: true, can_set_up: true }));
    server.mfa.enroll.mockResolvedValue({ data: { id: 'new', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABCD' } }, error: null });
    server.mfa.challengeAndVerify.mockImplementation(async () => {
      server.rpc.mockResolvedValue(access(true, false, false, { required: true, can_set_up: true }));
      server.listener!('MFA_CHALLENGE_VERIFIED', session());
      return { error: null };
    });
    show(<ProtectedRoute requireAdmin><p>Secret</p></ProtectedRoute>);
    await screen.findByRole('heading', { name: 'Set up two-step login' });
    expect(screen.queryByText('Secret')).toBeNull();
    type('Name of this authenticator', 'Phone');
    press('Continue');
    await screen.findByText('ABCD');
    type('Code from the app', '123456');
    press('Confirm');
    await screen.findByText('Secret');
  });

  it('the last authenticator cannot be removed', async () => {
    server.rpc.mockResolvedValue(access(true, false, false, { required: true, can_set_up: true }));
    factors(factor('a', 'Phone'));
    show(<TwoStepLogin />);
    expect(await screen.findByRole('button', { name: 'Remove: Phone' })).toBeDisabled();
    expect(screen.getByText(/only remove this one after/)).toBeInTheDocument();
  });
});

describe('in the profile', () => {
  it('a role that is off is not offered it, one that is optional is', async () => {
    server.rpc.mockResolvedValue(access(false, true, false, { can_set_up: false }));
    const first = show(<TwoStepLogin />);
    await waitFor(() => expect(server.rpc).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText('Two-step login')).toBeNull();
    first.unmount();
    server.rpc.mockResolvedValue(access(false, false, false, { can_set_up: true }));
    show(<TwoStepLogin />);
    await screen.findByRole('button', { name: 'Turn on two-step login' });
  });

  it('is not offered to participants', async () => {
    server.rpc.mockResolvedValue(access(false, false, false));
    show(<><TwoStepLogin /><p>Ready</p></>);
    await waitFor(() => expect(server.rpc).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText('Two-step login')).toBeNull();
  });

  it('someone who is no longer an instructor can still remove theirs', async () => {
    server.session = session(factor('a', 'Phone'));
    server.rpc.mockResolvedValue(access(false, false, false));
    factors(factor('a', 'Phone'));
    show(<TwoStepLogin />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove: Phone' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('your password alone is enough');
    press('Remove');
    await waitFor(() => expect(server.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'a' }));
  });

  it('an instructor turns it on: a name, the QR code, a code from the app', async () => {
    server.rpc.mockResolvedValue(access(false, true, false));
    factors(factor('old', 'Left halfway', 'unverified'));
    server.mfa.enroll.mockResolvedValue({ data: { id: 'new', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABCD' } }, error: null });
    server.mfa.challengeAndVerify.mockResolvedValue({ error: null });
    show(<TwoStepLogin />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on two-step login' }));
    press('Continue');
    expect(await screen.findByRole('alert')).toHaveTextContent('Give it a name');
    type('Name of this authenticator', ' Phone ');
    press('Continue');
    expect(await screen.findByText('ABCD')).toBeInTheDocument();
    expect(server.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
    expect(server.mfa.enroll).toHaveBeenCalledWith({ factorType: 'totp', friendlyName: 'Phone', issuer: 'My site' });
    factors(factor('new', 'Phone'));
    type('Code from the app', '123456');
    press('Confirm');
    expect(await screen.findByRole('status')).toHaveTextContent('Two-step login is on');
    expect(await screen.findByText(/Add a second authenticator/)).toBeInTheDocument();
  });
});
