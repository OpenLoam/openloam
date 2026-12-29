import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke } } }));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ siteName: 'The School', siteUrl: 'https://school.example/', isLoaded: true }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from 'sonner';
import { BadgeActions } from './BadgeActions';

const CERT = { id: '0f8fad5b-d9cb-469f-a165-70867728950e', course_title: 'Odling & mer', issued_on: '2026-02-01', participant_name: 'Kim Berg' };
const show = (own = false) => render(
  <QueryClientProvider client={new QueryClient()}><BadgeActions certificate={CERT} own={own} /></QueryClientProvider>,
);

describe('BadgeActions', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    invoke.mockResolvedValue({ data: { available: true }, error: null });
  });

  it('shows nothing when badges are not switched on, or the answer is missing', async () => {
    for (const answer of [{ data: { available: false }, error: null }, { data: null, error: new Error('404') }]) {
      invoke.mockClear().mockResolvedValue(answer);
      const { container, unmount } = show(true);
      await waitFor(() => expect(invoke).toHaveBeenCalledWith('open-badges/status', { method: 'GET' }));
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('own certificate: a plain LinkedIn link without the name', async () => {
    show(true);
    const link = await screen.findByRole('link', { name: /Add to LinkedIn/ });
    const url = new URL(link.getAttribute('href')!);
    expect(url.origin + url.pathname).toBe('https://www.linkedin.com/profile/add');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      startTask: 'CERTIFICATION_NAME', name: 'Odling & mer', organizationName: 'The School', issueYear: '2026', issueMonth: '2',
      certUrl: `https://school.example/certificate/${CERT.id}`,
    });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(url.href).not.toContain('Kim');
  });

  it('the public check has the badge address but no LinkedIn link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy badge address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`https://school.example/badges/${CERT.id}`));
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('downloads the signed text as it is, and says when it fails', async () => {
    const createObjectURL = vi.fn((_: Blob) => 'blob:x');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    show();
    const button = await screen.findByRole('button', { name: 'Download badge' });
    invoke.mockResolvedValue({ data: 'a.b.c', error: null });
    fireEvent.click(button);
    await waitFor(() => expect(names).toEqual(['odling-mer.jwt']));
    expect(invoke).toHaveBeenLastCalledWith(`open-badges/${CERT.id}`, { method: 'GET' });
    expect(createObjectURL.mock.calls[0][0].size).toBe(5);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockResolvedValue({ data: null, error: new Error('503') });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(names).toHaveLength(1);
    click.mockRestore();
  });
});
