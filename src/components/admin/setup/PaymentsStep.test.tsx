import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import i18n from '@/i18n';

// Stripe Connect in the setup guide: the choice is shown only when the installation has a platform.
let connection: Record<string, unknown> = { platformConfigured: false };
vi.mock('@/hooks/useStripeConnection', () => ({ useStripeConnection: () => ({ state: connection, isLoaded: true }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ paymentsAllowed: true, isEnabled: () => true }) }));
vi.mock('@/lib/integrations', () => ({ integrationStatus: () => 'server' }));
vi.mock('@/components/admin/StripeConnectSettings', () => ({ StripeConnectSettings: () => <div>koppla-kortet</div> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { PaymentsStep } from './SetupSteps';

describe('PaymentsStep', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    connection = { platformConfigured: false };
  });

  it('without platform: only own keys, as before, no choice', () => {
    render(<PaymentsStep onGoTo={() => {}} />);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByText(/docs\/self-hosting\.md/)).toBeInTheDocument();
    expect(screen.queryByText('koppla-kortet')).toBeNull();
  });

  it('with platform: own keys preselected, the choice "Koppla via …" shows the connection card', () => {
    connection = { platformConfigured: true, status: 'disconnected', platformName: 'Loam' };
    render(<PaymentsStep onGoTo={() => {}} />);
    expect(screen.getByRole('radiogroup')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Egna Stripe-nycklar' })).toBeChecked();
    expect(screen.queryByText('koppla-kortet')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Koppla via Loam' }));
    expect(screen.getByText('koppla-kortet')).toBeInTheDocument();
    expect(screen.queryByText(/docs\/self-hosting\.md/)).toBeNull();
  });

  it('already connected account: the platform is preselected; English texts exist', async () => {
    connection = { platformConfigured: true, status: 'connected', platformName: null };
    await i18n.changeLanguage('en');
    render(<PaymentsStep onGoTo={() => {}} />);
    expect(screen.getByRole('radio', { name: /^Connect via/ })).toBeChecked();
    expect(screen.getByText('koppla-kortet')).toBeInTheDocument();
  });
});
