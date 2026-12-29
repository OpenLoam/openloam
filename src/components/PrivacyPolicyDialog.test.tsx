import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { SystemPageRow } from '@/hooks/useSystemPage';
import i18n from '@/i18n';

let mockPage: SystemPageRow | null = null;
vi.mock('@/hooks/useSystemPage', () => ({ useSystemPage: () => ({ page: mockPage, isLoading: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'sv' }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useRetention', () => ({ useRetention: () => ({ retention: { v: 1, leadsMonths: 24, logsMonths: 12 }, isLoaded: true }) }));
vi.mock('@/hooks/usePurchaseRetention', () => ({ usePurchaseRetention: () => ({ purchaseRetention: { enabled: false, years: 7 } }) }));
vi.mock('@/hooks/useHasCommentArchive', () => ({ useHasCommentArchive: () => false }));
vi.mock('@/hooks/useHasInstructorPages', () => ({ useHasInstructorPages: () => false }));
vi.mock('@/hooks/useInstructorBilling', () => ({ useInstructorBilling: () => ({ billing: { enabled: false } }) }));
vi.mock('@/hooks/useStripeConnection', () => ({ useStripeConnection: () => ({ state: { platformConfigured: false }, isLoaded: true }) }));
vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({
    ownerName: 'Testföretaget AB', ownerOrgNr: '', ownerAddress: '', contactEmail: 'test@exempel.test', discordBotName: '',
  }),
}));
vi.mock('@/hooks/useDesignTokens', async () => {
  const { DEFAULT_TOKENS } = await import('@/lib/designTokens');
  return { useDesignTokens: () => ({ tokens: DEFAULT_TOKENS }) };
});

import { PrivacyPolicyDialogLink } from './PrivacyPolicyDialog';

const renderInLabel = () => render(
  <MemoryRouter>
    <label>
      <input type="checkbox" aria-label="godkänn" />
      Jag accepterar <PrivacyPolicyDialogLink>integritetspolicyn</PrivacyPolicyDialogLink>.
    </label>
  </MemoryRouter>,
);

describe('PrivacyPolicyDialogLink', () => {
  beforeEach(async () => { mockPage = null; await i18n.changeLanguage('sv'); });

  it('opens the default template in a dialog without ticking the checkbox', () => {
    renderInLabel();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'integritetspolicyn' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Testföretaget AB');
    expect(screen.getByRole('checkbox', { hidden: true })).not.toBeChecked();
    expect(screen.getByRole('link', { name: /Öppna i ny flik/ })).toHaveAttribute('href', '/sv/privacy');
  });

  it('shows the published block version when it exists', () => {
    mockPage = {
      id: '1', slug: 'system-integritet', lang: 'sv', status: 'published', title: 'Integritet',
      seo_title: null, seo_description: null, og_image_url: null, system_key: 'integritet',
      blocks: { v: 1, blocks: [{ id: 't', type: 'text', props: { html: '<p>Min egen policytext</p>' } }] },
    };
    renderInLabel();
    fireEvent.click(screen.getByRole('button', { name: 'integritetspolicyn' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Min egen policytext');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Testföretaget AB');
  });

  it('closes with the Stäng button', () => {
    renderInLabel();
    fireEvent.click(screen.getByRole('button', { name: 'integritetspolicyn' }));
    fireEvent.click(screen.getByText('Stäng', { selector: 'button' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
