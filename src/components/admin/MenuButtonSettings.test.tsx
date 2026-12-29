import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';
import { MenuButtonSettings } from './MenuButtonSettings';

// A fixed list, so that the test does not depend on which packs the site has installed.
vi.mock('@/i18n/installedLanguages.generated', () => ({
  PACK_LANGUAGES: [{ code: 'sv', name: 'Svenska', locale: 'sv-SE', help: true }],
}));

const { upsert, toastError } = vi.hoisted(() => ({ upsert: vi.fn(), toastError: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ upsert }) } }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));

const saved = { nav_cta_enabled: 'true', nav_cta_label: 'Book', nav_cta_href: '' };
const ui = (settings: Record<string, string>) => (
  <QueryClientProvider client={new QueryClient()}><MenuButtonSettings settings={settings} /></QueryClientProvider>
);
const label = () => document.getElementById('menu-button-label-en') as HTMLInputElement;
const save = () => screen.getAllByRole('button').at(-1) as HTMLButtonElement;

describe('MenuButtonSettings', () => {
  beforeEach(() => { upsert.mockReset().mockResolvedValue({ error: null }); toastError.mockReset(); });

  it('saves the settings together, and only changes the text in that language', async () => {
    render(ui(saved));
    expect(save().disabled).toBe(true);
    fireEvent.change(label(), { target: { value: ' Contact ' } });
    fireEvent.click(save());
    await waitFor(() => expect(upsert).toHaveBeenCalledOnce());
    expect(upsert.mock.calls[0][0].map((r: { key: string; value: string }) => [r.key, r.value])).toEqual([
      ['nav_cta_enabled', 'true'], ['nav_cta_labels', '{"v":1,"labels":{"sv":"Book","en":"Contact"}}'], ['nav_cta_href', ''],
    ]);
  });

  it('keeps an unsaved edit when other settings are saved and fetched again', () => {
    const { rerender } = render(ui(saved));
    fireEvent.change(label(), { target: { value: 'Contact' } });
    rerender(ui({ ...saved, modules: '{}' }));
    expect(label().value).toBe('Contact');
  });

  it('says so when it could not be saved, and keeps the edit', async () => {
    upsert.mockResolvedValue({ error: { message: 'no' } });
    render(ui(saved));
    fireEvent.change(label(), { target: { value: 'Contact' } });
    fireEvent.click(save());
    await waitFor(() => expect(toastError).toHaveBeenCalledOnce());
    expect(label().value).toBe('Contact');
  });
});
