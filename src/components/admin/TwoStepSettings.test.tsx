import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n/adminTexts';
import i18n from '@/i18n';

const db = vi.hoisted(() => ({ policy: vi.fn(), rpc: vi.fn(), invoke: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => {
  const q = { select: () => q, maybeSingle: db.policy };
  return { supabase: { from: () => q, rpc: db.rpc, functions: { invoke: db.invoke } } };
});
vi.mock('sonner', () => ({ toast: db.toast }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));

import { TwoStepSettings } from './TwoStepSettings';

const person = (user_id: string, name: string, more = {}) => ({
  user_id, name, email: `${user_id}@example.com`, is_admin: false, is_instructor: false, authenticators: 0, last_reset_at: null, last_reset_by: null, ...more,
});
const people = [
  person('me', 'Me', { is_admin: true, authenticators: 2 }),
  person('ina', 'Ina', { is_instructor: true, authenticators: 1 }),
  person('bo', 'Bo', { is_instructor: true, last_reset_at: '2027-01-02T10:00:00Z', last_reset_by: 'Me' }),
];
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><TwoStepSettings /></MemoryRouter></QueryClientProvider>);

beforeEach(async () => {
  await i18n.changeLanguage('en');
  db.policy.mockResolvedValue({ data: { admin: 'optional', instructor: 'optional', participant: 'off' }, error: null });
  db.rpc.mockImplementation(async (name: string) => (name === 'get_two_step_status' ? { data: people, error: null } : { error: null }));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('two-step login in the settings', () => {
  it('offers only the levels a role can have, and names those who would have to set it up', async () => {
    show();
    const admins = await screen.findByRole('radiogroup', { name: 'Admins' });
    expect(within(admins).getAllByRole('radio')).toHaveLength(2);
    await screen.findByText('Bo');
    expect(screen.queryByText(/Not set up yet/)).toBeNull();
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Instructors' })).getByRole('radio', { name: 'Required' }));
    expect(screen.getByText(/Not set up yet/)).toHaveTextContent(': Bo.');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(db.rpc).toHaveBeenCalledWith('set_two_step_policy', { p_admin: 'optional', p_instructor: 'required', p_participant: 'off' }));
    expect(db.toast.success).toHaveBeenCalled();
  });

  it('explains why it cannot be required before one has it oneself', async () => {
    show();
    fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'Admins' })).getByRole('radio', { name: 'Required' }));
    db.rpc.mockResolvedValue({ error: { message: 'x', hint: 'two_step_own_first' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(db.toast.error).toHaveBeenCalledWith(expect.stringContaining('for yourself first')));
  });

  it('resets somebody else after a question, and says so when the email failed', async () => {
    db.invoke.mockResolvedValue({ data: { reset: true, mailed: false }, error: null });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Reset: Ina' }));
    expect(screen.getByText(/Reset 2 Jan 2027 by Me/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset: Me' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset: Bo' })).toBeNull();
    expect(db.invoke).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(db.invoke).toHaveBeenCalledWith('reset-two-step-login', { body: { userId: 'ina' } }));
    await waitFor(() => expect(db.toast.warning).toHaveBeenCalledWith(expect.stringContaining('ina@example.com')));
  });

  it('is not shown before the migration has been run', async () => {
    db.policy.mockResolvedValue({ data: null, error: { code: 'PGRST205' } });
    const { container } = show();
    await waitFor(() => expect(db.policy).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
