import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';

vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/RichTextEditor', () => ({
  RichTextEditor: ({ onChange }: { onChange: (html: string) => void }) => <textarea aria-label="body" onChange={(e) => onChange(e.target.value)} />,
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const db = vi.hoisted(() => ({ tables: {} as Record<string, unknown> }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order', 'in', 'not', 'update', 'delete', 'insert']) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data: null, error: null });
      chain.single = async () => ({ data: { id: 'new' }, error: null });
      const own = db.tables[table];
      const answer = own && !Array.isArray(own) ? { data: null, error: own } : { data: own ?? [], error: null };
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok);
      return chain;
    },
  },
}));

import { BlogTab } from './BlogTab';

const tag = (id: string, name: string, lang: string | null = null) => ({ id, name, name_en: null, slug: id, sort_order: 0, lang });
const post = (id: string, tags: string[] = [], over = {}) => ({
  id, title: `Post ${id}`, slug: id, excerpt: null, body: '', is_published: false, published_at: null, scheduled_publish_at: null,
  scheduled_unpublish_at: null, lang: 'en', blog_post_tags: tags.map((t) => ({ tag_id: t, blog_tags: { name: t } })), ...over,
});
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><BlogTab /></MemoryRouter></QueryClientProvider>);
const titles = () => screen.queryAllByText(/^Post /).map((e) => e.textContent);
const status = (name: RegExp) => within(screen.getByRole('group', { name: 'Show posts by status' })).getByRole('button', { name });
const tagChoice = () => screen.getByRole('combobox', { name: 'Show posts with the tag' }) as HTMLSelectElement;

describe('the filter above the blog list', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    db.tables = {
      blog_tags: [tag('zen', 'Zen'), tag('travel', 'Travel', 'en'), tag('unused', 'Unused')],
      blog_posts: [
        post('live', ['zen'], { is_published: true }), post('was-ai', [], { is_published: true }), post('draft', ['travel']),
        post('ai', ['zen']), post('scheduled', [], { scheduled_publish_at: '2099-01-01T00:00:00Z' }),
      ],
      mcp_drafts: ['ai', 'was-ai'].map((id) => ({ blog_post_id: id, taken_over_at: null })),
    };
  });

  it('shows published, drafts and AI drafts, with the number of each', async () => {
    show();
    await screen.findByText('AI draft');
    expect(titles()).toHaveLength(5);
    expect(status(/^All \(5\)$/)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(status(/^Published \(2\)$/));
    expect(titles()).toEqual(['Post live', 'Post was-ai']);
    // Scheduled posts and AI drafts are drafts too.
    fireEvent.click(status(/^Drafts \(3\)$/));
    expect(titles()).toEqual(['Post draft', 'Post ai', 'Post scheduled']);
    expect(status(/^Drafts/)).toHaveAttribute('aria-pressed', 'true');
    // A published post is no longer an AI draft, whoever wrote it.
    fireEvent.click(status(/^From AI \(1\)$/));
    expect(titles()).toEqual(['Post ai']);
    expect(screen.getByText('Showing 1 of 5')).toBeInTheDocument();
  });

  it('combines a tag with the status, and offers only tags in use', async () => {
    show();
    await screen.findByText('AI draft');
    expect([...tagChoice().options].map((o) => o.text)).toEqual(['All tags', 'Zen', 'Travel (English)']);
    fireEvent.change(tagChoice(), { target: { value: 'zen' } });
    expect(titles()).toEqual(['Post live', 'Post ai']);
    fireEvent.click(status(/^Drafts \(1\)$/));
    expect(titles()).toEqual(['Post ai']);
    fireEvent.change(tagChoice(), { target: { value: 'travel' } });
    fireEvent.click(status(/^Published \(0\)$/));
    expect(titles()).toEqual([]);
    expect(screen.getByText('No posts match the filter.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all posts' }));
    expect(titles()).toHaveLength(5);
    expect(tagChoice().value).toBe('');
  });

  it('without AI drafts the choice is not there', async () => {
    db.tables.mcp_drafts = { code: 'PGRST205', message: 'no table' };
    show();
    await screen.findByText('Post live');
    expect(screen.queryByRole('button', { name: /^From AI/ })).toBeNull();
  });

  it('a new post is shown even if the filter would hide it', async () => {
    show();
    await screen.findByText('AI draft');
    fireEvent.click(status(/^Published/));
    fireEvent.click(screen.getByRole('button', { name: 'New post' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText('Post title'), { target: { value: 'Hello' } });
    fireEvent.change(within(dialog).getByLabelText('body'), { target: { value: '<p>Hi</p>' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(status(/^All/)).toHaveAttribute('aria-pressed', 'true');
  });
});
