import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['en', 'sv'], isLoaded: true, isSettled: true }) }));
vi.mock('@/hooks/useDefaultLanguage', () => ({ useDefaultLanguage: () => ({ defaultLanguage: 'en', isLoaded: true, isSettled: true }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'a' }, isAdmin: true }) }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
const writes: Record<string, unknown>[] = [];
let answer: { data: unknown; error: unknown };
vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'order']) chain[m] = () => chain;
  for (const m of ['insert', 'update']) chain[m] = (row: Record<string, unknown>) => { writes.push(row); return chain; };
  chain.maybeSingle = async () => answer;
  chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
  return { supabase: { from: () => chain, rpc: async () => ({ data: [], error: null }) } };
});
import { CourseDialog } from './CourseDialog';

const vtt = 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n';
const open = (trailer: string) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const course = { id: 'c', title: 'T', slug: 't', language: 'en', is_free: true, price_cents: 0, trailer_url: trailer };
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><CourseDialog open course={course as unknown as Parameters<typeof CourseDialog>[0]['course']} onClose={() => {}} /></MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
};
const pick = (name: string, text: string) => {
  const file = new File([text], name);
  Object.defineProperty(file, 'text', { value: async () => text });
  fireEvent.change(screen.getByTestId('captions-file'), { target: { files: [file] } });
};
const save = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
  await waitFor(() => expect(writes).toHaveLength(1));
  return writes[0];
};
beforeEach(async () => { await i18n.changeLanguage('en'); writes.length = 0; toastError.mockClear(); answer = { data: { trailer_captions: null }, error: null }; });

describe('captions in the course dialog', () => {
  it('saves a caption file and its language', async () => {
    open('https://x.test/a.mp4');
    await screen.findByRole('button', { name: 'Choose a .vtt file' });
    pick('a.vtt', vtt);
    await screen.findByRole('button', { name: 'Replace the file' });
    expect((await save()).trailer_captions).toEqual({ lang: 'en', vtt });
  });

  it('refuses another file, and sends nothing when the captions are unchanged', async () => {
    open('https://x.test/a.mp4');
    await screen.findByRole('button', { name: 'Choose a .vtt file' });
    pick('a.html', vtt);
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    pick('a.vtt', '<script>');
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2));
    expect(await save()).not.toHaveProperty('trailer_captions');
  });

  it('removes captions', async () => {
    answer = { data: { trailer_captions: { lang: 'sv', vtt } }, error: null };
    open('https://x.test/a.mp4');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the captions' }));
    expect((await save()).trailer_captions).toBeNull();
  });

  it('leaves the captions behind when the film is another one', async () => {
    answer = { data: { trailer_captions: { lang: 'sv', vtt } }, error: null };
    open('https://x.test/a.mp4');
    await screen.findByRole('button', { name: 'Remove the captions' });
    fireEvent.change(screen.getByLabelText('Course trailer (URL)'), { target: { value: 'https://x.test/b.mp4' } });
    expect(screen.getByRole('button', { name: 'Choose a .vtt file' })).toBeInTheDocument();
    expect((await save()).trailer_captions).toBeNull();
  });

  it('is hidden for a video service, and before the database has the column', async () => {
    const service = open('https://www.youtube.com/watch?v=abcdefghijk');
    await waitFor(() => expect(service.isFetching()).toBe(0));
    expect(screen.queryByTestId('captions-file')).toBeNull();
    cleanup();
    answer = { data: null, error: { code: '42703' } };
    const file = open('https://x.test/a.mp4');
    await waitFor(() => expect(file.isFetching()).toBe(0));
    expect(screen.queryByTestId('captions-file')).toBeNull();
    expect(await save()).not.toHaveProperty('trailer_captions');
  });
});
