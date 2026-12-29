import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const m = vi.hoisted(() => ({
  upload: vi.fn(),
  listFolder: vi.fn(),
  prepareImage: vi.fn(),
  auth: { user: { id: 'a0000000-0000-4000-8000-000000000002' }, isAdmin: true },
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: m.auth.user } }, error: null }), onAuthStateChange: () => {} },
    storage: { from: () => ({ upload: m.upload, getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x.test/${p}` } }) }) },
  },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => m.auth }));
vi.mock('@/lib/mediaStorage', () => ({
  listFolder: m.listFolder, createPlaceholder: vi.fn(async () => {}), countFiles: vi.fn(), removeFolder: vi.fn(),
}));
vi.mock('@/lib/prepareImage', async (original) => ({ ...(await original<object>()), prepareImage: m.prepareImage }));
vi.mock('sonner', () => ({ toast: m.toast }));

import { MediaLibrary } from './MediaLibrary';
import { mediaUploads } from '@/lib/mediaUploads';

const image = (name: string) => new File(['x'], name, { type: 'image/png' });
const images = (n: number) => Array.from({ length: n }, (_, i) => image(`${i + 1}.png`));
const input = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;
const choose = (files: File[]) => fireEvent.change(input(), { target: { files } });
const dropData = (files: File[]) => ({ dataTransfer: { types: ['Files'], files, items: [], dropEffect: '' } });
const idle = () => waitFor(() => expect(mediaUploads.getState().running).toBe(false));

function show(props: Partial<Parameters<typeof MediaLibrary>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}><MediaLibrary open inline onClose={() => {}} {...props} /></QueryClientProvider>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.clearAllMocks();
  m.auth.isAdmin = true;
  m.upload.mockResolvedValue({ error: null });
  m.prepareImage.mockImplementation(async (f: File) => f);
  m.listFolder.mockImplementation(async (path: string) => (path === '' ? [{ name: 'summer', isFolder: true }, { name: '1-old.png', isFolder: false }] : []));
});
afterEach(async () => { await idle(); mediaUploads.clear(); });

describe('MediaLibrary uploads', () => {
  it('uploads several files, says how it went and refreshes the list once', async () => {
    show();
    await screen.findByText('summer');
    expect(input().multiple).toBe(true);
    const before = m.listFolder.mock.calls.length;
    choose(images(5));
    expect(screen.getByRole('status')).toHaveTextContent('0 of 5 done');
    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('5 images uploaded'));
    expect(m.upload).toHaveBeenCalledTimes(5);
    await waitFor(() => expect(m.listFolder.mock.calls.length).toBe(before + 1));
  });

  it('shows which files failed and why, and tries only those again', async () => {
    m.upload.mockImplementation(async (path: string) => ({ error: path.endsWith('2.png') ? new Error('offline') : null }));
    show();
    choose(images(3));
    expect(await screen.findByText('Could not upload 2.png: offline')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('2 of 3 uploaded, 1 failed');
    m.upload.mockClear().mockResolvedValue({ error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('button', { name: /Uploading/ })).toHaveFocus();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 image uploaded'));
    expect(m.upload).toHaveBeenCalledTimes(1);
  });

  it('refuses more than 50 files', () => {
    show();
    choose(images(51));
    expect(m.toast.error).toHaveBeenCalledWith(expect.stringContaining('at most 50'));
    expect(m.prepareImage).not.toHaveBeenCalled();
  });

  it('takes dropped images and names what was skipped', async () => {
    show();
    fireEvent.drop(screen.getByTestId('media-drop-zone'), dropData([image('a.png'), new File([''], 'b.pdf', { type: 'application/pdf' })]));
    await idle();
    expect(m.upload).toHaveBeenCalledTimes(1);
    expect(m.toast.warning).toHaveBeenCalledWith('Only images can be dropped here. Skipped: b.pdf');
  });

  it('stops the browser from opening a file dropped beside the library', () => {
    show();
    const event = createEvent.drop(document.body, dropData([image('a.png')]));
    fireEvent(document.body, event);
    expect(event.defaultPrevented).toBe(true);
    expect(m.prepareImage).not.toHaveBeenCalled();
  });

  it('uploads to the folder that was open when the files were chosen', async () => {
    let release = () => {};
    m.prepareImage.mockImplementationOnce((f: File) => new Promise((resolve) => { release = () => resolve(f); }));
    show();
    await screen.findByText('summer');
    choose(images(2));
    fireEvent.click(screen.getByText('summer'));
    await waitFor(() => expect(m.prepareImage).toHaveBeenCalled());
    await act(async () => release());
    await idle();
    expect(m.upload.mock.calls.map(([path]) => path)).toEqual([expect.stringMatching(/^\d+-1\.png$/), expect.stringMatching(/^\d+-2\.png$/)]);
  });

  it('keeps an instructor in the own folder', async () => {
    m.auth.isAdmin = false;
    show();
    choose(images(1));
    await idle();
    expect(m.upload.mock.calls[0][0]).toMatch(new RegExp(`^instructors/${m.auth.user.id}/\\d+-1\\.png$`));
  });

  it('carries on after closing, reports as a message and can be retried when opened again', async () => {
    let release = () => {};
    m.prepareImage.mockImplementationOnce((f: File) => new Promise((resolve) => { release = () => resolve(f); }));
    m.upload.mockResolvedValueOnce({ error: new Error('offline') });
    const { unmount } = show();
    choose(images(2));
    unmount();
    expect(m.toast.warning).toHaveBeenCalledWith(expect.stringContaining('continues in the background'), expect.anything());
    await waitFor(() => expect(m.prepareImage).toHaveBeenCalled());
    release();
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('1 of 2 uploaded, 1 failed', expect.anything()));
    show();
    expect(screen.getByText('Could not upload 1.png: offline')).toBeInTheDocument();
  });

  it('keeps a failure that comes during the closing animation', async () => {
    // Radix keeps the dialog mounted while an exit animation runs; jsdom has none, so pretend
    const real = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => new Proxy(real(el, pseudo), {
      get: (style, key) => {
        if (key === 'animationName') return (el as HTMLElement).dataset?.state === 'closed' ? 'exit' : 'enter';
        const value = Reflect.get(style, key);
        return typeof value === 'function' ? value.bind(style) : value;
      },
    }));
    try {
      let release = () => {};
      m.prepareImage.mockImplementationOnce((f: File) => new Promise((resolve) => { release = () => resolve(f); }));
      m.upload.mockResolvedValueOnce({ error: new Error('offline') });
      const client = new QueryClient();
      const library = (open: boolean) => (
        <QueryClientProvider client={client}><MediaLibrary open={open} onClose={() => {}} /></QueryClientProvider>
      );
      const { rerender, unmount } = render(library(true));
      choose(images(1));
      await waitFor(() => expect(m.prepareImage).toHaveBeenCalled());
      rerender(library(false));
      expect(screen.getByTestId('media-drop-zone')).toBeInTheDocument(); // still on its way out
      await act(async () => release());
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('0 of 1 uploaded, 1 failed', expect.anything()));
      unmount();
      expect(mediaUploads.getState().failed).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });

  it('moves focus to the upload button when the result is dismissed', async () => {
    m.upload.mockResolvedValue({ error: new Error('offline') });
    show();
    choose(images(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Could not upload/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Upload images' })).toHaveFocus();
  });

  it('uploading several in select mode picks nothing; a click picks one', async () => {
    const onSelect = vi.fn();
    show({ inline: false, onSelect });
    await screen.findByAltText('1-old.png');
    choose(images(2));
    await idle();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByAltText('1-old.png'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('https://x.test/1-old.png');
  });
});
