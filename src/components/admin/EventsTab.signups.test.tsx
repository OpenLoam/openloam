import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

const m = vi.hoisted(() => ({ deleted: vi.fn(), result: {} as { data: unknown; error: unknown }, toastError: vi.fn(), tables: {} as Record<string, unknown[]> }));
vi.mock('sonner', () => ({ toast: { error: m.toastError, success: vi.fn() } }));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['en'], isLoaded: true, isSettled: true }) }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const k of ['select', 'eq', 'order', 'in']) chain[k] = () => chain;
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: m.tables[table] ?? [], error: null }).then(ok);
      chain.delete = () => ({ match: (x: unknown) => { m.deleted(x); return { select: async () => m.result }; } });
      return chain;
    },
  },
}));

import { EventsTab } from './EventsTab';

const signup = (n: number, part: object) => ({
  id: `s${n}`, event_id: 'e1', event_date: '2027-03-01', user_id: `u${n}`, created_at: '2026-12-01T10:00:00Z',
  payment_status: 'paid', amount_paid_cents: 0, stripe_session_id: null, withdrawal_consent_at: null, ...part,
});

async function openSignups() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><EventsTab /></MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByTitle('Show sign-ups'));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('Free person');
  return dialog;
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  m.result = { data: [{ id: 's1' }], error: null };
  m.tables = {
    events: [{ id: 'e1', title: 'Clay night', event_type: 'single', recurrence_rule: null, recurrence_day: null, duration_minutes: 60, start_time: '2027-03-01T18:00:00Z', end_time: null, location_type: 'online', location_name: null, max_participants: null, is_published: true }],
    profiles: ['Free', 'Paid', 'Refunded', 'Pending'].map((name, i) => ({ id: `u${i + 1}`, name: `${name} person`, email: null })),
    event_signups: [
      signup(1, {}),
      signup(2, { amount_paid_cents: 10000, stripe_session_id: 'cs_2' }),
      signup(3, { payment_status: 'refunded', amount_paid_cents: 10000, stripe_session_id: 'cs_3' }),
      signup(4, { payment_status: 'pending', stripe_session_id: 'cs_4' }),
    ],
  };
  await i18n.changeLanguage('en');
});

describe('Sign-ups that belong to a purchase', () => {
  it('have no remove button, and the list says why', async () => {
    const dialog = await openSignups();
    expect(within(dialog).getAllByRole('button', { name: /^Remove sign-up/ }).map((b) => b.getAttribute('aria-label')))
      .toEqual(['Remove sign-up: Free person', 'Remove sign-up: Pending person']);
    expect(within(dialog).getAllByText("Belongs to a purchase, can't be removed")).toHaveLength(2);
    expect(dialog).toHaveTextContent('they show what the payment was for');
    expect(within(dialog).getByText('Refunded')).toBeInTheDocument();
  });

  it('are not mentioned when there are none', async () => {
    m.tables.event_signups = [signup(1, {})];
    expect(await openSignups()).not.toHaveTextContent('they show what the payment was for');
  });

  it('gives the reason when the database refuses', async () => {
    m.result = { data: null, error: { code: 'P0001', message: 'kept', hint: 'signup_purchased' } };
    const dialog = await openSignups();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove sign-up: Pending person' }));
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith(expect.stringContaining('they show what the payment was for')));
    expect(m.deleted).toHaveBeenCalledWith({ id: 's4' });
  });

  it('says so when a payment is under way', async () => {
    m.result = { data: null, error: { code: 'P0001', message: 'open', hint: 'signup_open_payment' } };
    const dialog = await openSignups();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove sign-up: Pending person' }));
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith(expect.stringContaining('has been started and is not finished')));
  });

  it('a free sign-up is removed as before', async () => {
    const dialog = await openSignups();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove sign-up: Free person' }));
    await waitFor(() => expect(m.deleted).toHaveBeenCalledWith({ id: 's1' }));
    expect(m.toastError).not.toHaveBeenCalled();
  });
});
