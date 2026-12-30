import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let answer: { data: unknown; error: unknown };
vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq']) chain[m] = () => chain;
  chain.maybeSingle = async () => answer;
  return { supabase: { from: () => chain } };
});
import { TrailerVideo } from './TrailerVideo';

const show = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { client, ...render(<QueryClientProvider client={client}><TrailerVideo courseId="c" src="https://x.test/a.mp4" title="Course" /></QueryClientProvider>) };
};
const blobs: Blob[] = [];
beforeEach(() => {
  blobs.length = 0;
  URL.createObjectURL = vi.fn((b: Blob) => { blobs.push(b); return 'blob:captions'; }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe('a trailer that is a video file', () => {
  it('shows its captions, as text that cannot run', async () => {
    answer = { data: { trailer_captions: { lang: 'sv', vtt: 'WEBVTT\n\n00:00.000 --> 00:02.000\nHej\n' } }, error: null };
    const { container, unmount } = show();
    await waitFor(() => expect(container.querySelector('track')).not.toBeNull());
    const track = container.querySelector('track')!;
    expect(track.getAttribute('kind')).toBe('captions');
    expect(track.getAttribute('srclang')).toBe('sv');
    expect(track.getAttribute('src')).toBe('blob:captions');
    expect(blobs[0].type).toBe('text/vtt');
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:captions');
  });

  it('plays without captions when there are none, or before the database has the column', async () => {
    for (const a of [{ data: { trailer_captions: null }, error: null }, { data: null, error: { code: '42703' } }]) {
      answer = a;
      const { client, container, unmount } = show();
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(container.querySelector('video')!.getAttribute('src')).toBe('https://x.test/a.mp4');
      expect(container.querySelector('track')).toBeNull();
      unmount();
    }
  });
});
