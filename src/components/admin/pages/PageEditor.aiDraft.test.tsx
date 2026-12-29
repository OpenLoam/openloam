import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

// An AI assistant may change its draft while a person has it open: the editor must not save over a newer version.
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => true, isPathEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useCampaign', () => ({ useCampaign: () => ({ data: null, isError: false }) }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));

const db = vi.hoisted(() => ({ version: 'v1', blocks: [] as unknown[], marks: [] as unknown[] | { code: string; message: string }, filters: [] as unknown[][] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      let filters: unknown[] | null = null;
      for (const m of ['select', 'not', 'order']) chain[m] = () => chain;
      chain.eq = (c: string, v: unknown) => { filters?.push(`${c}=${v}`); return chain; };
      chain.update = () => { filters = []; db.filters.push(filters); return chain; };
      chain.single = async () => {
        if (filters?.some((f) => String(f).startsWith('updated_at=') && f !== `updated_at=${db.version}`)) return { data: null, error: { code: 'PGRST116', message: '0 rows' } };
        return { data: { id: 'p1', title: 'Page', slug: 'page', lang: 'en', status: 'draft', updated_at: 'v1', blocks: { v: 2, blocks: db.blocks } }, error: null };
      };
      const answer = table === 'mcp_drafts' && !Array.isArray(db.marks) ? { data: null, error: db.marks } : { data: db.marks, error: null };
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok);
      return chain;
    },
  },
}));

import { PageEditor } from './PageEditor';

const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><PageEditor pageId="p1" onClose={() => {}} /></MemoryRouter></QueryClientProvider>);
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const mark = (taken: string | null) => [{ page_id: 'p1', taken_over_at: taken }];

describe('a page draft from an AI assistant in the editor', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    db.version = 'v1'; db.blocks = []; db.marks = mark(null); db.filters = [];
  });

  it.each(['Save draft', 'Publish'])('%s is refused when the assistant has changed the draft since it was opened', async (button) => {
    show();
    expect(await screen.findByText(/An AI assistant wrote this draft/)).toBeInTheDocument();
    db.version = 'v2';
    await click(button);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Not saved'), expect.anything()));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('shows the films in the blocks, and warns about those that may be paid material', async () => {
    const BUNNY = 'https://player.mediadelivery.net/embed/12345/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
    const video = { id: 'b1', type: 'video', props: { url: 'https://vimeo.com/123456789' } };
    db.blocks = [video];
    const view = show();
    expect(await screen.findByRole('link', { name: 'https://vimeo.com/123456789' })).toBeInTheDocument();
    expect(screen.queryByText(/paid material/)).toBeNull();
    view.unmount();
    db.blocks = [{ id: 'b0', type: 'hero', props: { videoUrl: BUNNY } }, video];
    const both = show();
    expect(await screen.findByText(/contains 2 films/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: BUNNY })).toBeInTheDocument();
    expect(screen.getByText(/paid material/)).toBeInTheDocument();
    both.unmount();
    db.marks = [];
    show();
    expect(await screen.findByRole('button', { name: 'Publish' })).toBeInTheDocument();
    expect(screen.queryByText(/contains/)).toBeNull();
  });

  it('the version that was opened is saved, and after that the draft is a person\'s', async () => {
    show();
    await click('Save draft');
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await click('Save draft');
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
    expect(db.filters).toEqual([['id=p1', 'updated_at=v1'], ['id=p1']]);
  });

  it('asks for the version when the mark cannot be checked, but not for a person\'s page or before the migration', async () => {
    for (const [marks, filters] of [
      [{ code: '500', message: 'down' }, ['id=p1', 'updated_at=v1']], [[], ['id=p1']], [mark('2026-12-25'), ['id=p1']], [{ code: 'PGRST205', message: 'no table' }, ['id=p1']],
    ] as const) {
      db.marks = marks as typeof db.marks; db.filters = []; toast.success.mockClear();
      const view = show();
      await click('Save draft');
      await waitFor(() => expect(toast.success).toHaveBeenCalled());
      expect(db.filters).toEqual([filters]);
      view.unmount();
    }
  });
});
