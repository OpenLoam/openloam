import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

const api = vi.hoisted(() => ({ invoke: vi.fn(), linked: null as string | null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: api.invoke },
    auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) },
    from: () => ({ select: () => ({ eq: () => Object.assign(Promise.resolve({ data: [] }), {
      maybeSingle: async () => ({ data: { name: 'Anna', discord_user_id: api.linked }, error: null }),
    }) }) }),
  },
}));
vi.mock('@/hooks/useAuth', () => { const user = { id: 'u1', email: 'a@example.com' }; return { useAuth: () => ({ user, signOut: vi.fn() }) }; });
vi.mock('@/components/ProtectedRoute', () => ({ ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/PageTitle', () => ({ PageTitle: () => null }));
vi.mock('@/components/instructors/OwnInstructorPage', () => ({ OwnInstructorPage: () => null }));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['en'] }) }));
vi.mock('@/hooks/useTaxProfile', async () => { const { parseTaxProfile } = await import('@/lib/taxProfile'); return { useTaxProfile: () => ({ taxProfile: parseTaxProfile(null) }) }; });
vi.mock('@/hooks/useCurrencyPrefs', () => ({ useCurrencyPrefs: () => ({ currency: 'EUR', showVat: true, setCurrency: vi.fn(), setShowVat: vi.fn(), saving: false }) }));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ discordBotName: 'Bot' }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', setLanguage: vi.fn() }) }));

import AppProfile from './AppProfile';

const open = (address: string) => {
  window.history.replaceState(null, '', address);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AppProfile /></MemoryRouter></QueryClientProvider>);
};

describe('returning from Discord', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    api.invoke.mockReset();
    api.linked = null;
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  });

  it('confirms the link with the proof, takes it out of the address and gives the member role', async () => {
    api.invoke.mockImplementation(async () => { api.linked = '123456789012345678'; return { data: { result: 'linked' }, error: null }; });
    open('/app/profil?discord=confirm&x=1#proof.sig');
    expect(await screen.findByText(i18n.t('profil:discordIdSaved'))).toBeTruthy();
    expect(api.invoke.mock.calls).toEqual([['discord-link', { body: { action: 'confirm', proof: 'proof.sig' } }]]);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/app/profil?x=1');
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(['/api/discord-assign-role']);
  });

  it('says why when the link was started from another account, and gives no role', async () => {
    api.invoke.mockResolvedValue({ data: { result: 'wrong_account' }, error: null });
    open('/app/profil?discord=confirm#proof.sig');
    expect(await screen.findByText(i18n.t('profil:discordLinkResult_wrong_account'))).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('an answer without anything to confirm calls nothing', async () => {
    open('/app/profil?discord=cancelled');
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(api.invoke).not.toHaveBeenCalled();
  });
});
