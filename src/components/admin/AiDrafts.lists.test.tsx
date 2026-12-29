import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

// Drafts from an AI assistant are marked in Admin → Blog and Pages. The lists must work without the marks.
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => true, isPathEnabled: () => true, paymentsAllowed: true }) }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn() } }));

// Radix (the select) needs these, which jsdom lacks.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;

type Answer = { data: unknown; error: unknown };
const db = vi.hoisted(() => ({ tables: {} as Record<string, unknown>, updates: [] as { row: unknown; filters: unknown[] }[], updated: [] as unknown[], asked: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (table: string) => {
      db.asked.push(table);
      const chain: Record<string, unknown> = {};
      let update: { row: unknown; filters: unknown[] } | null = null;
      for (const m of ['select', 'order', 'in', 'not', 'delete', 'insert']) chain[m] = () => chain;
      chain.eq = (c: string, v: unknown) => { update?.filters.push([c, v]); return chain; };
      chain.update = (row: unknown) => { update = { row, filters: [] }; db.updates.push(update); return chain; };
      chain.maybeSingle = async () => ({ data: null, error: null });
      const own = db.tables[table];
      const answer: Answer = own && !Array.isArray(own) ? { data: null, error: own } : { data: own ?? [], error: null };
      chain.then = (ok: (v: Answer) => unknown, no: () => unknown) => Promise.resolve(update ? { data: db.updated, error: null } : answer).then(ok, no);
      return chain;
    },
  },
}));

import { BlogTab } from './BlogTab';
import { CampaignsTab } from './CampaignsTab';
import { PagesTab } from './pages/PagesTab';

const SEEN = '2026-12-25T10:00:00.123456+00:00';
const post = (id: string, over = {}) => ({
  id, title: `Post ${id}`, slug: id, excerpt: null, body: '<p>x</p>', is_published: false, published_at: null, scheduled_publish_at: null,
  scheduled_unpublish_at: null, lang: 'en', updated_at: SEEN, blog_post_tags: [], ...over,
});
const page = (id: string, status = 'draft') => ({ id, title: `Page ${id}`, slug: id, lang: 'en', status, updated_at: SEEN, system_key: null, campaign_id: null });
const show = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);

describe('AI drafts in the admin lists', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    toastError.mockClear();
    db.updates = []; db.asked = []; db.updated = [{ id: 'ai' }];
    db.tables = {
      blog_posts: [post('mine'), post('ai'), post('edited'), post('live', { is_published: true })],
      pages: [page('mine'), page('ai'), page('live', 'published')],
      mcp_drafts: ['ai', 'edited', 'live'].map((id) => ({ blog_post_id: id, page_id: id, taken_over_at: id === 'ai' ? null : SEEN })),
    };
  });

  it('marks unpublished ones only, and says whether a person has edited them', async () => {
    show(<BlogTab />);
    expect(await screen.findAllByText(/^AI draft/)).toHaveLength(2);
    expect(screen.getByText('AI draft').parentElement).toHaveTextContent('Post ai');
    expect(screen.getByText('AI draft, edited').parentElement).toHaveTextContent('Post edited');
  });

  it('marks pages in the same way', async () => {
    show(<PagesTab />);
    expect((await screen.findByText('AI draft')).parentElement).toHaveTextContent('Page ai');
    expect(screen.getAllByText(/^AI draft/)).toHaveLength(1);
  });

  it('the editor shows which film an AI draft holds, with a warning when it may be paid material', async () => {
    const YOUTUBE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    const PRIVATE = 'https://vimeo.com/123456789/0a1b2c3d4e';
    const open = async (id: string, video_url: string) => {
      db.tables.blog_posts = [post(id, { video_url })];
      show(<BlogTab />);
      await screen.findByText(id === 'ai' ? 'AI draft' : `Post ${id}`);
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }).nextElementSibling!); // the pencil
      await screen.findByRole('dialog');
    };
    await open('ai', YOUTUBE);
    expect(screen.getByRole('link', { name: YOUTUBE })).toHaveAttribute('href', YOUTUBE);
    expect(screen.getByText(/contains a film/)).toBeInTheDocument();
    expect(screen.queryByText(/paid material/)).toBeNull();
    cleanup();
    await open('ai', PRIVATE);
    expect(screen.getByRole('link', { name: PRIVATE })).toBeInTheDocument();
    expect(screen.getByText(/paid material/)).toBeInTheDocument();
    cleanup();
    await open('mine', PRIVATE);
    expect(screen.queryByText(/contains a film/)).toBeNull();
    cleanup();
    // The marks cannot be fetched: every draft may be the assistant's.
    db.tables.mcp_drafts = { code: '500', message: 'down' };
    await open('mine', PRIVATE);
    expect(screen.getByText(/paid material/)).toBeInTheDocument();
  });

  it('before the migration has run the lists look as before', async () => {
    db.tables.mcp_drafts = { code: 'PGRST205', message: 'no table' };
    show(<><BlogTab /><PagesTab /></>);
    expect(await screen.findByText('Post ai')).toBeInTheDocument();
    expect(await screen.findByText('Page ai')).toBeInTheDocument();
    expect(screen.queryByText(/^AI draft/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when the marks could not be fetched, and still shows the list', async () => {
    db.tables.mcp_drafts = { code: '500', message: 'down' };
    show(<BlogTab />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not check which drafts');
    expect(await screen.findByText('Post ai')).toBeInTheDocument();
  });

  const click = (name: string, n: number) => fireEvent.click(screen.getAllByRole('button', { name })[n]);

  it('Publish in the list opens an untouched AI draft instead, and publishes the others as before', async () => {
    show(<BlogTab />);
    await screen.findByText('AI draft');
    click('Publish', 1);
    expect(await screen.findByText(/An AI assistant wrote this draft/)).toBeInTheDocument();
    expect(db.updates).toEqual([]);
    cleanup();
    show(<BlogTab />);
    await screen.findByText('AI draft');
    click('Publish', 0);
    await waitFor(() => expect(db.updates).toHaveLength(1));
    click('Publish', 2);
    await waitFor(() => expect(db.updates).toHaveLength(2));
    click('Unpublish', 0);
    await waitFor(() => expect(db.updates).toHaveLength(3));
    expect(db.updates.map((u) => u.filters)).toEqual([[['id', 'mine']], [['id', 'edited']], [['id', 'live']]]);
  });

  it('does so also when the list has not heard of the mark yet, and for every draft when it cannot be checked', async () => {
    const marks = db.tables.mcp_drafts;
    db.tables.mcp_drafts = [];
    show(<BlogTab />);
    await screen.findByText('Post ai');
    db.tables.mcp_drafts = marks;
    click('Publish', 1);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    cleanup();
    db.tables.mcp_drafts = { code: '500', message: 'down' };
    show(<BlogTab />);
    await screen.findByText('Post mine');
    click('Publish', 0);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(db.updates).toEqual([]);
  });

  it('showing it on the home page does not make a draft count as read', async () => {
    show(<BlogTab />);
    await screen.findByText('AI draft');
    fireEvent.click(screen.getAllByTitle('Show on home page')[1]);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(db.updates).toEqual([]);
  });

  it('before the migration has run a post is published from the list', async () => {
    db.tables.mcp_drafts = { code: 'PGRST205', message: 'no table' };
    show(<BlogTab />);
    await screen.findByText('Post ai');
    click('Publish', 1);
    await waitFor(() => expect(db.updates.map((u) => u.filters)).toEqual([[['id', 'ai']]]));
  });

  it('the editor never saves over a version that is newer than the one it shows', async () => {
    db.updated = [];
    show(<BlogTab initialEditId="ai" />);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('Not saved'), expect.anything()));
    expect(db.updates[0].filters).toEqual([['id', 'ai'], ['updated_at', SEEN]]);
    expect(screen.getByRole('dialog')).toBeInTheDocument(); // what was written is still there
    db.updated = [{ id: 'ai' }];
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a campaign offers no draft that nobody has read', async () => {
    const options = async () => {
      show(<CampaignsTab />);
      fireEvent.click(await screen.findByRole('button', { name: 'Create campaign' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Products' }));
      const box = (await within(dialog).findByText('Select blog post')).closest('button')!;
      await waitFor(() => expect(db.asked).toContain('mcp_drafts'));
      await act(async () => {});
      const hint = within(dialog).queryByText(/opened and saved them under Blog/) !== null;
      fireEvent.keyDown(box, { key: 'Enter' });
      const names = (await screen.findAllByRole('option')).map((o) => o.textContent);
      cleanup();
      db.asked = [];
      return [names, hint];
    };
    expect(await options()).toEqual([['Post mine', 'Post edited', 'Post live'], true]);
    db.tables.mcp_drafts = { code: '500', message: 'down' };
    expect(await options()).toEqual([['Post live'], true]);
    db.tables.mcp_drafts = { code: 'PGRST205', message: 'no table' };
    expect(await options()).toEqual([['Post mine', 'Post ai', 'Post edited', 'Post live'], false]);
  });

  it('tells the person in the editor who wrote the draft', async () => {
    show(<BlogTab initialEditId="ai" />);
    expect(await screen.findByText(/An AI assistant wrote this draft.*The assistant can change the draft until/)).toBeInTheDocument();
  });
});
