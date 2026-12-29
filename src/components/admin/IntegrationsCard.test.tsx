import { describe, it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n from '@/i18n';

let settings: Record<string, string | boolean> = { discordGuildId: '', bookingUrl: '', mailProvider: 'resend', ownerNameRaw: 'Acme AB', isLoaded: true, ownerAddress: 'Gatan 1', ownerOrgNr: '556000-0000' };
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => settings }));

let paymentsAllowed = false;
let modulesLoaded = true;
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ paymentsAllowed, isLoaded: modulesLoaded }) }));

let stripeState: Record<string, unknown> = { platformConfigured: false };
vi.mock('@/hooks/useStripeConnection', () => ({ useStripeConnection: () => ({ state: stripeState, isLoaded: true }) }));

const { upsert } = vi.hoisted(() => ({ upsert: vi.fn(async (_row: { key: string; value: string }) => ({ error: null })) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ upsert }) } }));

import { IntegrationsCard } from './IntegrationsCard';

let queryClient: QueryClient;
const render = (ui: ReactElement) => {
  queryClient = new QueryClient();
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
};

function statusOf(label: string) {
  const row = screen.getByText(label).closest('li') as HTMLElement;
  return within(row).getByText(/./, { selector: '[data-status]' }).getAttribute('data-status');
}

describe('IntegrationsCard', () => {
  afterEach(() => { settings = { discordGuildId: '', bookingUrl: '', mailProvider: 'resend', ownerNameRaw: 'Acme AB', isLoaded: true, ownerAddress: 'Gatan 1', ownerOrgNr: '556000-0000' }; paymentsAllowed = false; stripeState = { platformConfigured: false }; return i18n.changeLanguage('sv'); });

  it('shows Inte konfigurerad when nothing is set, and server secrets as checked on the server', async () => {
    await i18n.changeLanguage('sv');
    render(<IntegrationsCard />);
    expect(statusOf('Discord')).toBe('missing');
    expect(statusOf('Cal.com')).toBe('missing');
    expect(statusOf('Stripe')).toBe('server');
    expect(statusOf('Bunny (video)')).toBe('none');
    expect(screen.getAllByText('Inte konfigurerad').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Kontrolleras på servern', { selector: '[data-status]' })).toHaveLength(2);
  });

  it('shows Konfigurerad when Server ID and booking link exist in the settings', async () => {
    await i18n.changeLanguage('sv');
    settings = { ...settings, discordGuildId: '123', bookingUrl: 'https://cal.com/x' };
    render(<IntegrationsCard />);
    expect(statusOf('Discord')).toBe('configured');
    expect(statusOf('Cal.com')).toBe('configured');
  });

  it('warns about missing seller details only when payments are on', async () => {
    await i18n.changeLanguage('sv');
    settings = { ...settings, ownerAddress: '', ownerOrgNr: '' };
    const { unmount } = render(<IntegrationsCard />);
    expect(screen.queryByTestId('business-info-warning')).toBeNull();
    unmount();
    paymentsAllowed = true;
    render(<IntegrationsCard />);
    expect(screen.getByTestId('business-info-warning')).toHaveTextContent('adress, organisationsnummer');
  });

  it('shows no warning while the modules load, and a missing name counts', async () => {
    await i18n.changeLanguage('sv');
    paymentsAllowed = true;
    modulesLoaded = false;
    settings = { ...settings, ownerNameRaw: '' };
    const { unmount } = render(<IntegrationsCard />);
    expect(screen.queryByTestId('business-info-warning')).toBeNull();
    unmount();
    modulesLoaded = true;
    render(<IntegrationsCard />);
    expect(screen.getByTestId('business-info-warning')).toHaveTextContent('namn');
  });

  it('shows only variable names and follows the language', async () => {
    await i18n.changeLanguage('en');
    render(<IntegrationsCard />);
    expect(screen.getByText('Integrations')).toBeInTheDocument();
    expect(screen.getByText('STRIPE_SECRET_KEY')).toBeInTheDocument();
    expect(screen.getAllByText('Not configured').length).toBeGreaterThan(0);
  });

  it('email shows the variables of the service in use', async () => {
    await i18n.changeLanguage('en');
    const { unmount } = render(<IntegrationsCard />);
    expect(screen.getByText('RESEND_API_KEY')).toBeInTheDocument();
    expect(screen.queryByText('BREVO_API_KEY')).toBeNull();
    unmount();
    settings = { ...settings, mailProvider: 'brevo' };
    render(<IntegrationsCard />);
    expect(screen.getByText('BREVO_API_KEY')).toBeInTheDocument();
    expect(screen.getByText('MAIL_PROVIDER')).toBeInTheDocument();
    expect(screen.queryByText('RESEND_API_KEY')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Brevo' })).toBeChecked();
  });

  it('the choice of email service writes only the public signal', async () => {
    await i18n.changeLanguage('en');
    render(<IntegrationsCard />);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    fireEvent.click(screen.getByRole('radio', { name: 'Brevo' }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['site-settings'] }));
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0][0]).toMatchObject({ key: 'mail_provider', value: 'brevo' });
  });

  it('shows no row for Stripe platform when there is no platform', async () => {
    await i18n.changeLanguage('sv');
    render(<IntegrationsCard />);
    expect(screen.queryByTestId('stripe-platform-row')).toBeNull();
    expect(screen.queryByText('Stripe-plattform')).toBeNull();
  });

  it('shows the row with connection and test mode when a platform is configured', async () => {
    await i18n.changeLanguage('sv');
    stripeState = { platformConfigured: true, status: 'connected', active: true, livemode: false, platformReachable: true, platformName: 'Loam' };
    render(<IntegrationsCard />);
    const row = screen.getByTestId('stripe-platform-row');
    expect(within(row).getByText('Stripe-plattform')).toBeInTheDocument();
    expect(row).toHaveTextContent('Kopplad och aktiv · Testläge');
    expect(row).toHaveTextContent('Betalningar via Loam');
  });

  it('shows Inte kopplad in English', async () => {
    await i18n.changeLanguage('en');
    stripeState = { platformConfigured: true, status: 'disconnected', active: false, livemode: null, platformReachable: false, platformName: null };
    render(<IntegrationsCard />);
    const row = screen.getByTestId('stripe-platform-row');
    expect(row).toHaveTextContent('Stripe platform');
    expect(row).toHaveTextContent('Not connected');
    expect(row).toHaveTextContent('not responding');
  });
});
