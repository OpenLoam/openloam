import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { DEFAULT_TAX_PROFILE, type TaxProfile } from '@/lib/taxProfile';
import type { StripeConnectionState } from '@/lib/stripeConnection';

let taxProfile: TaxProfile = DEFAULT_TAX_PROFILE;
let connection: StripeConnectionState = { platformConfigured: false };

vi.mock('@/hooks/useTaxProfile', () => ({ useTaxProfile: () => ({ taxProfile, isLoaded: true }) }));
vi.mock('@/hooks/useStripeConnection', () => ({ useStripeConnection: () => ({ state: connection }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'sv' }) }));
vi.mock('@/components/admin/TaxProfileSettings', () => ({ TaxProfileSettings: () => <div>tax-card</div> }));
vi.mock('@/components/admin/StripeConnectSettings', () => ({ StripeConnectSettings: () => <div>stripe-card</div> }));

import { PaymentSettingsSection } from './PaymentSettingsSection';

const details = () => screen.getByText('Inställningar för betalningar').closest('details') as HTMLDetailsElement;

describe('PaymentSettingsSection', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); });
  afterEach(() => {
    taxProfile = DEFAULT_TAX_PROFILE;
    connection = { platformConfigured: false };
    window.history.replaceState(null, '', '/');
  });

  it('is collapsed and summarises the default tax profile', () => {
    render(<PaymentSettingsSection />);
    expect(details().open).toBe(false);
    expect(screen.getByText('moms 25 % inkl.')).toBeInTheDocument();
    // The cards stay mounted while collapsed (the Stripe card reads the return parameter on mount).
    expect(screen.getByText('tax-card')).toBeInTheDocument();
    expect(screen.getByText('stripe-card')).toBeInTheDocument();
  });

  it('shows "no tax" when the seller is not registered and adds the Stripe status with a platform', () => {
    taxProfile = { ...DEFAULT_TAX_PROFILE, registered: false };
    connection = { platformConfigured: true, status: 'connected' } as StripeConnectionState;
    render(<PaymentSettingsSection />);
    expect(screen.getByText('Ingen skatt · Stripe: kopplad')).toBeInTheDocument();
  });

  it('opens by itself on the return from Stripe Connect', () => {
    window.history.replaceState(null, '', '/admin?tab=betalningar&stripe=connected');
    render(<PaymentSettingsSection />);
    expect(details().open).toBe(true);
  });
});
