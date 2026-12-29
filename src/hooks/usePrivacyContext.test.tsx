import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook as render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const settings = vi.hoisted(() => ({ stripePlatformConnected: false }));
const retentionMock = vi.hoisted(() => ({ value: { v: 1, leadsMonths: 24, logsMonths: 12 } }));
const connection = vi.hoisted(() => ({ state: { platformConfigured: false } as Record<string, unknown> }));

vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({
    ownerName: 'Ägaren', ownerOrgNr: '', ownerAddress: '', contactEmail: 'a@b.test', discordBotName: '',
    discordGuildId: '', bookingUrl: '', stripePlatformConnected: settings.stripePlatformConnected,
  }),
}));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useRetention', () => ({ useRetention: () => ({ retention: retentionMock.value, isLoaded: true }) }));
vi.mock('@/hooks/usePurchaseRetention', () => ({ usePurchaseRetention: () => ({ purchaseRetention: { enabled: false, years: 10 } }) }));
vi.mock('@/hooks/useStripeConnection', () => ({ useStripeConnection: () => ({ state: connection.state, isLoaded: true }) }));

const comments = vi.hoisted(() => ({ any: false }));
vi.mock('@/hooks/useHasCommentArchive', () => ({ useHasCommentArchive: () => comments.any }));

const instructorPages = vi.hoisted(() => ({ any: false }));
vi.mock('@/hooks/useHasInstructorPages', () => ({ useHasInstructorPages: () => instructorPages.any }));

const fees = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@/integrations/supabase/client', () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: fees.value === null ? null : { value: fees.value }, error: null }) };
  return { supabase: { from: () => chain } };
});

import { usePrivacyContext } from './usePrivacyContext';

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapperFor = (client: QueryClient) => ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const renderHook = <T,>(hook: () => T, options = { wrapper: wrapperFor(newClient()) }) => render(hook, options);

beforeEach(() => {
  settings.stripePlatformConnected = false;
  connection.state = { platformConfigured: false };
});

describe('usePrivacyContext: the Stripe Connect platform', () => {
  it('off: no platform when the public flag is missing, even if admin\'s status says connected', () => {
    connection.state = { platformConfigured: true, status: 'connected', active: true, platformName: 'Plattformen' };
    const { result } = renderHook(() => usePrivacyContext('sv'));
    expect(result.current.active.stripePlatform).toBeUndefined();
  });

  it('on for visitors: the flag is enough, the name falls back to Stripe Connect', () => {
    settings.stripePlatformConnected = true;
    const { result } = renderHook(() => usePrivacyContext('sv'));
    expect(result.current.active.stripePlatform).toBe('Stripe Connect');
  });

  it('on for admin: the platform\'s name from the status', () => {
    settings.stripePlatformConnected = true;
    connection.state = { platformConfigured: true, status: 'connected', active: false, platformName: 'LearningLoam' };
    const { result } = renderHook(() => usePrivacyContext('en'));
    expect(result.current.active.stripePlatform).toBe('LearningLoam');
  });
});

describe('usePrivacyContext: retention times', () => {
  it('for with the configured times', () => {
    retentionMock.value = { v: 1, leadsMonths: 6, logsMonths: 3 };
    const { result } = renderHook(() => usePrivacyContext('sv'));
    expect(result.current.retention).toEqual({ leadsMonths: 6, logsMonths: 3 });
    expect(result.current.purchaseYears).toBe(10);
    retentionMock.value = { v: 1, leadsMonths: 24, logsMonths: 12 };
  });
});

describe('usePrivacyContext: instructor pages', () => {
  it('follows whether any page is turned on', () => {
    expect(renderHook(() => usePrivacyContext('sv')).result.current.active.instructorPages).toBe(false);
    instructorPages.any = true;
    expect(renderHook(() => usePrivacyContext('sv')).result.current.active.instructorPages).toBe(true);
    instructorPages.any = false;
  });
});

describe('usePrivacyContext: instructor fees', () => {
  it.each([
    ['nothing is saved', null, false],
    ['the fee is on', '{"v":1,"enabled":true,"feeCents":5000}', true],
    ['the fee has been turned off, since old invoices are still kept', '{"v":1,"enabled":false,"feeCents":5000}', true],
    ['only instructors with a price of their own were charged', '{"v":1,"enabled":false,"feeCents":0}', true],
  ])('%s', async (_name, value, expected) => {
    fees.value = value;
    const client = newClient();
    const { result } = renderHook(() => usePrivacyContext('sv'), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(client.getQueryState(['instructor-billing'])?.status).toBe('success'));
    await waitFor(() => expect(result.current.active.instructorFees).toBe(expected));
  });
});

describe('usePrivacyContext: comments from the previous blog', () => {
  it('follows whether there are any', () => {
    expect(renderHook(() => usePrivacyContext('sv')).result.current.active.commentArchive).toBe(false);
    comments.any = true;
    expect(renderHook(() => usePrivacyContext('sv')).result.current.active.commentArchive).toBe(true);
    comments.any = false;
  });
});
