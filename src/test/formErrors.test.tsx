import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { InvoiceOrderForm } from '@/components/InvoiceOrderForm';
import ForgotPassword from '@/pages/ForgotPassword';
import Login from '@/pages/Login';
import NewPassword from '@/pages/NewPassword';
import Signup from '@/pages/Signup';
import Unsubscribe from '@/pages/Unsubscribe';

/** Errors are read out, tied to their field, and take the focus there. */
const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(), signUp: vi.fn(), updateUser: vi.fn(), resetPasswordForEmail: vi.fn(),
  getSession: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'order']) chain[m] = () => chain;
  chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
  chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
  return { supabase: { auth, from: () => chain } };
});
// The checkbox measures itself; jsdom cannot.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/PageTitle', () => ({ PageTitle: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', email: '' } }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', setLanguage: vi.fn() }) }));

const show = (ui: JSX.Element, path = '/') => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></QueryClientProvider>,
);
const field = (id: string) => document.getElementById(id)!;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** The field has the focus, is marked as wrong, and its description is the error text. */
async function expectFieldError(input: HTMLElement, message: string | RegExp) {
  await waitFor(() => expect(input).toHaveFocus());
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveAccessibleDescription(message);
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  auth.getSession.mockResolvedValue({ data: { session: { access_token: 'x' } } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('login', () => {
  const submit = async (message: string) => {
    auth.signInWithPassword.mockResolvedValue({ error: { message } });
    show(<Login />);
    type('email', 'a@example.com');
    type('password', 'secret');
    press('Log in');
    return screen.findByRole('alert');
  };
  it('wrong credentials: both fields are marked and the first gets the focus', async () => {
    const alert = await submit('Invalid login credentials');
    await expectFieldError(field('email'), alert.textContent!);
    expect(field('password')).toHaveAttribute('aria-invalid', 'true');
  });
  it('an error that is not about a field marks none and leaves the focus', async () => {
    const alert = await submit('Network down');
    expect(alert).toHaveTextContent('Network down');
    expect(document.querySelector('[aria-invalid]')).toBeNull();
    expect(field('email')).not.toHaveFocus();
  });
});

describe('sign up', () => {
  const fill = (password: string) => {
    show(<Signup />);
    type('name', 'Alex');
    type('email', 'a@example.com');
    type('password', password);
  };
  it('goes to the terms box, then to a weak password, and announces the result', async () => {
    fill('short');
    const [terms] = screen.getAllByRole('checkbox');
    press('Create account');
    await expectFieldError(terms, screen.getByRole('alert').textContent!);
    fireEvent.click(terms);
    press('Create account');
    await expectFieldError(field('password'), screen.getByRole('alert').textContent!);
    expect(terms).not.toHaveAttribute('aria-invalid');
    expect(auth.signUp).not.toHaveBeenCalled();

    type('password', 'long-enough-1A!');
    auth.signUp.mockResolvedValue({ data: { user: null }, error: null });
    press('Create account');
    expect(await screen.findByRole('status')).toHaveTextContent('a@example.com');
  });
  it('an address that is taken points at the email field', async () => {
    fill('long-enough-1A!');
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    auth.signUp.mockResolvedValue({ data: {}, error: { message: 'User already registered' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    press('Create account');
    await screen.findByRole('alert');
    await expectFieldError(field('email'), screen.getByRole('alert').textContent!);
  });
});

describe('password', () => {
  it('new password: points at the field that is wrong', async () => {
    show(<NewPassword />);
    const first = await waitFor(() => { expect(field('password')).not.toBeNull(); return field('password'); });
    const second = field('confirm');
    fireEvent.change(first, { target: { value: 'short' } });
    fireEvent.change(second, { target: { value: 'short' } });
    fireEvent.submit(first.closest('form')!);
    await expectFieldError(first, screen.getByRole('alert').textContent!);
    fireEvent.change(first, { target: { value: 'long-enough-1A!' } });
    fireEvent.submit(first.closest('form')!);
    await expectFieldError(second, screen.getByRole('alert').textContent!);
    expect(first).not.toHaveAttribute('aria-invalid');
  });
  it('forgotten password: error is an alert, the result a status', async () => {
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { message: 'x' } }).mockResolvedValueOnce({ error: null });
    show(<ForgotPassword />);
    type('email', 'a@example.com');
    fireEvent.submit(field('email').closest('form')!);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.submit(field('email').closest('form')!);
    expect(await screen.findByRole('status')).toHaveTextContent('a@example.com');
  });
});

it('invoice form: every error belongs to its field, and the first one gets the focus', async () => {
  show(<InvoiceOrderForm target={{ kind: 'service', serviceId: 's' }} netCents={10000} currency="SEK" onOrdered={() => {}} />);
  press(/invoice/i);
  const name = field('inv-name');
  fireEvent.submit(name.closest('form')!);
  await waitFor(() => expect(name).toHaveFocus());
  const fields = [...document.querySelectorAll<HTMLElement>('[aria-invalid="true"]')];
  expect(fields.map((f) => f.id)).toEqual(['inv-name', 'inv-org', 'inv-address', 'inv-email', 'inv-domestic']);
  for (const f of fields) expect(f).toHaveAccessibleDescription(/\S/);
  // With the first one corrected, the next in turn gets it
  fireEvent.change(name, { target: { value: 'Company' } });
  expect(name).not.toHaveAttribute('aria-invalid');
  fireEvent.submit(name.closest('form')!);
  await waitFor(() => expect(field('inv-org')).toHaveFocus());
});

describe('unsubscribe', () => {
  it('announces the answer from the server, but not that the link is incomplete', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) }));
    show(<Unsubscribe />, '/?token=t&category=nyheter');
    expect(await screen.findByRole('status')).toBeInTheDocument();
    cleanup();
    show(<Unsubscribe />);
    expect(await screen.findByRole('heading')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
