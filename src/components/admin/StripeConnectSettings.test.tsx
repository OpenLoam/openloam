import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import svAdmin from '../../../language-packs/sv/locales/admin.json';
import enAdmin from '@/i18n/locales/en/admin.json';

type Json = Record<string, unknown>;
let status: Json = { platformConfigured: false };
let pendingCount = 0;
const invoke = vi.fn();
const realLocation = window.location;

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    from: () => ({
      select: () => ({ eq: () => ({ eq: async () => ({ count: pendingCount, error: null }) }) }),
    }),
  },
}));

import { StripeConnectSettings } from './StripeConnectSettings';

const base: Json = {
  platformConfigured: true, status: 'disconnected', platformReachable: true,
  platformName: 'Loam', applicationFee: '2 % per betalning',
};
const connected: Json = {
  ...base, status: 'connected', accountId: 'acct_123', livemode: true, active: false,
  connectedAt: '2026-12-01T10:00:00Z', chargesEnabled: true,
};

function setup() {
  invoke.mockImplementation(async (_name: string, opts: { body: { action: string } }) => {
    if (opts.body.action === 'status') return { data: status, error: null };
    return { data: { ok: true }, error: null };
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><StripeConnectSettings /></QueryClientProvider>);
}
const actions = () => invoke.mock.calls.map((c) => (c[1] as { body: Json }).body);

describe('StripeConnectSettings', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); invoke.mockReset(); pendingCount = 0; });
  afterEach(() => { Object.defineProperty(window, 'location', { configurable: true, value: realLocation }); status = { platformConfigured: false }; window.history.replaceState(null, '', '/'); });

  it('shows nothing without a configured platform', async () => {
    const { container } = setup();
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith('stripe-connect', { body: { action: 'status' } });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when the status call fails', async () => {
    const qc = new QueryClient();
    invoke.mockResolvedValue({ data: null, error: { context: { json: async () => ({ error: 'Forbidden' }) } } });
    const { container } = render(<QueryClientProvider client={qc}><StripeConnectSettings /></QueryClientProvider>);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the platform\'s fee model before connecting and starts the connection in test mode', async () => {
    status = base;
    setup();
    expect(await screen.findByTestId('stripe-fee')).toHaveTextContent('2 % per betalning');
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign, search: '' } });
    invoke.mockImplementation(async (_n: string, o: { body: { action: string } }) =>
      o.body.action === 'status' ? { data: status, error: null } : { data: { authorize_url: 'https://connect.example/auth' }, error: null });
    fireEvent.click(screen.getByText('Koppla i testläge'));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://connect.example/auth'));
    expect(actions()).toContainEqual({ action: 'start', mode: 'test' });
  });

  it('refuses to redirect to an unsafe address', async () => {
    status = base;
    setup();
    await screen.findByText('Koppla Stripe');
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign, search: '' } });
    invoke.mockImplementation(async (_n: string, o: { body: { action: string } }) =>
      o.body.action === 'status' ? { data: status, error: null } : { data: { authorize_url: 'javascript:alert(1)' }, error: null });
    fireEvent.click(screen.getByText('Koppla Stripe'));
    await waitFor(() => expect(actions()).toContainEqual({ action: 'start', mode: 'live' }));
    expect(assign).not.toHaveBeenCalled();
  });

  it('marks test mode clearly and warns when the account cannot take payments', async () => {
    status = { ...connected, livemode: false, chargesEnabled: false };
    setup();
    expect(await screen.findByTestId('stripe-test-banner')).toHaveTextContent('TESTLÄGE');
    expect(screen.getByTestId('stripe-mode')).toHaveAttribute('data-mode', 'test');
    expect(screen.getByTestId('stripe-charges-warning')).toBeInTheDocument();
  });

  it('shows no test banner in live mode and can activate for new purchases', async () => {
    status = connected;
    setup();
    await screen.findByText('acct_123');
    expect(screen.queryByTestId('stripe-test-banner')).toBeNull();
    fireEvent.click(screen.getByText('Använd för nya köp'));
    await waitFor(() => expect(actions()).toContainEqual({ action: 'activate' }));
  });

  it('can stop using the connection when it is active', async () => {
    status = { ...connected, active: true };
    setup();
    fireEvent.click(await screen.findByText('Sluta använda för nya köp'));
    await waitFor(() => expect(actions()).toContainEqual({ action: 'deactivate' }));
  });

  it('warns about pending payments on disconnect', async () => {
    status = connected;
    pendingCount = 3;
    setup();
    fireEvent.click(await screen.findByText('Koppla från'));
    expect(await screen.findByTestId('stripe-pending-warning')).toHaveTextContent('3 väntande');
  });

  it('does not warn when no payments are pending, and disconnects', async () => {
    status = connected;
    pendingCount = 0;
    setup();
    fireEvent.click(await screen.findByText('Koppla från'));
    const confirm = (await screen.findAllByText('Koppla från')).at(-1) as HTMLElement;
    expect(screen.queryByTestId('stripe-pending-warning')).toBeNull();
    fireEvent.click(confirm);
    await waitFor(() => expect(actions()).toContainEqual({ action: 'disconnect' }));
  });

  it('offers "Koppla från ändå" when the platform does not respond', async () => {
    status = connected;
    setup();
    fireEvent.click(await screen.findByText('Koppla från'));
    const confirm = (await screen.findAllByText('Koppla från')).at(-1) as HTMLElement;
    invoke.mockImplementation(async (_n: string, o: { body: { action: string; force?: boolean } }) => {
      if (o.body.action === 'status') return { data: status, error: null };
      if (o.body.force) return { data: { ok: true }, error: null };
      return { data: null, error: { context: { json: async () => ({ error: 'platform_unavailable' }) } } };
    });
    fireEvent.click(confirm);
    expect(await screen.findByTestId('stripe-force-warning')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Koppla från ändå (bara här)'));
    await waitFor(() => expect(actions()).toContainEqual({ action: 'disconnect', force: true }));
  });

  it('shows a message after return from the platform and clears the parameter', async () => {
    status = { ...connected, active: false };
    window.history.replaceState(null, '', '/admin?tab=betalningar&stripe=cancelled');
    setup();
    expect(await screen.findByTestId('stripe-return-message')).toHaveTextContent('Kopplingen avbröts');
    await waitFor(() => expect(window.location.search).not.toContain('stripe='));
  });

  it('follows the language (English)', async () => {
    await i18n.changeLanguage('en');
    status = base;
    setup();
    expect(await screen.findByText('Connect in test mode')).toBeInTheDocument();
    expect(screen.getByText('Platform fee')).toBeInTheDocument();
  });
});

describe('stripeConnect keys', () => {
  const flat = (o: Json, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v as Json, `${p}${k}.`) : [`${p}${k}`]));
  it('exists in both languages with the same set', () => {
    const sv = flat(svAdmin.stripeConnect as Json).sort();
    const en = flat(enAdmin.stripeConnect as Json).sort();
    expect(sv.length).toBeGreaterThan(30);
    expect(en).toEqual(sv);
  });
});
