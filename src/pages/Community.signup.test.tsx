import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { stockholmDate } from '@/lib/eventOccurrences';

const m = vi.hoisted(() => ({ result: {} as { data: unknown; error: unknown }, tables: {} as Record<string, unknown[]> }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/PageHero', () => ({ PageHero: () => null }));
vi.mock('@/components/SystemPage', () => ({ SystemPage: ({ legacy }: { legacy: JSX.Element }) => legacy }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', setLanguage: vi.fn() }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ paymentsAllowed: true, isPathEnabled: () => true, isEnabled: () => true }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: async () => ({ data: 1, error: null }),
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const k of ['select', 'eq', 'order', 'in']) chain[k] = () => chain;
      chain.maybeSingle = async () => ({ data: null, error: null });
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: m.tables[table] ?? [], error: null }).then(ok);
      chain.insert = async () => ({ error: { code: '23505', message: 'duplicate key', hint: null } });
      chain.delete = () => ({ match: () => ({ select: async () => m.result }) });
      return chain;
    },
  },
}));

import Community from './Community';

const start = new Date(Date.now() + 7 * 86_400_000);
function show(price_type: string, signup: object) {
  m.tables = {
    events: [{ id: 'e1', title: 'Clay night', event_type: 'single', start_time: start.toISOString(), duration_minutes: 60, location_type: 'online', max_participants: null, price_type, price_cents: price_type === 'paid' ? 10000 : null, currency: 'SEK' }],
    event_signups: [{ event_date: stockholmDate(start), payment_status: 'paid', amount_paid_cents: 0, stripe_session_id: null, withdrawal_consent_at: null, ...signup }],
  };
  render(
    <HelmetProvider><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Community /></MemoryRouter>
    </QueryClientProvider></HelmetProvider>,
  );
}

beforeEach(async () => { m.result = { data: [{ id: 's1' }], error: null }; await i18n.changeLanguage('en'); });

describe('Cancelling a sign-up', () => {
  it.each(['paid', 'free', 'donation'])('is not offered for a purchase when the event is now %s', async (price) => {
    show(price, { amount_paid_cents: 10000, stripe_session_id: 'cs_1' });
    expect(await screen.findByText(/You have a paid sign-up/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Contact us if you can't come" })).toHaveAttribute('href', expect.stringContaining('om=Clay%20night'));
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('is not offered for a free sign-up when the event is now paid', async () => {
    show('paid', {});
    expect(await screen.findByText(/You are signed up/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('works as before for a free sign-up', async () => {
    show('free', {});
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Sign up' })).toBeInTheDocument();
  });

  it.each([
    [{ data: null, error: { hint: 'signup_purchased', message: 'kept' } }, /is paid for and can't be cancelled here/],
    [{ data: null, error: { hint: 'signup_open_payment', message: 'open' } }, /is not finished/],
    [{ data: [], error: null }, /could not be cancelled/],
  ])('says so when the sign-up is still there', async (result, text) => {
    m.result = result;
    show('free', {});
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
});

describe('Signing up when there is already a row for the date', () => {
  it('tells a refunded buyer why a new sign-up is not possible', async () => {
    show('free', { payment_status: 'refunded', amount_paid_cents: 10000, stripe_session_id: 'cs_1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Sign up' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You already have a sign-up for this date');
  });

  it('shows the sign-up that was made in another tab', async () => {
    show('free', { payment_status: 'pending' });
    const button = await screen.findByRole('button', { name: 'Sign up' });
    (m.tables.event_signups[0] as { payment_status: string }).payment_status = 'paid';
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
