import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import i18n from '@/i18n';

const db = vi.hoisted(() => ({
  post: {} as Record<string, unknown>,
  updates: [] as Record<string, unknown>[],
  tables: [] as string[],
}));
vi.mock('@/integrations/supabase/client', () => {
  const builder = (table: string) => {
    db.tables.push(table);
    const list = table === 'blog_posts' ? [db.post] : table === 'blog_comment_archive'
      ? [{ id: 'c', post_id: 'p', parent_id: null, posted_at: null, body: 'An old comment', role: 'reader' }] : [];
    let one = false;
    const b: Record<string, unknown> = {
      update: (row: Record<string, unknown>) => { db.updates.push(row); return b; },
      single: () => { one = true; return b; },
      maybeSingle: () => { one = true; return b; },
      then: (ok: (v: unknown) => void) => Promise.resolve({ data: one ? (list[0] ?? null) : list, error: null, count: list.length }).then(ok),
    };
    for (const m of ['select', 'eq', 'neq', 'lt', 'gt', 'in', 'is', 'not', 'order', 'limit', 'range', 'ilike', 'insert', 'delete', 'upsert']) b[m] = () => b;
    return b;
  };
  return {
    supabase: {
      from: builder,
      auth: { getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: null } }) },
    },
  };
});
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: false, loading: false, user: null }) }));

import { BlogTab } from './BlogTab';
import BlogPost from '@/pages/BlogPost';

const POST = { id: 'p', title: 'T', slug: 't', body: '<p>x</p>', lang: 'en', is_published: true, published_at: null, created_at: '2019-05-01T00:00:00Z', byline: null, blog_post_tags: [] };
const wrap = (ui: React.ReactNode) => render(
  <HelmetProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/blog/t']}>{ui}</MemoryRouter></QueryClientProvider></HelmetProvider>,
);
const SWITCH = { name: 'Show comments from the previous blog' };

beforeEach(async () => {
  Object.assign(db, { updates: [], tables: [] });
  await i18n.changeLanguage('en');
});

describe('comments from the previous blog in the post dialog', () => {
  const save = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Save', hidden: false }));
    await waitFor(() => expect(db.updates).toHaveLength(1));
    return db.updates[0];
  };

  it('can be switched off for one imported post', async () => {
    db.post = { ...POST, import_source_id: 'g', show_comment_archive: true };
    wrap(<BlogTab initialEditId="p" />);
    const box = await screen.findByRole('switch', SWITCH);
    expect(box).toBeChecked();
    expect(await screen.findByText('An old comment')).toBeInTheDocument();
    fireEvent.click(box);
    expect(await save()).toMatchObject({ show_comment_archive: false });
  });

  it.each([
    ['before the migration', { import_source_id: 'g' }],
    ['on a post that was not imported', { import_source_id: null, show_comment_archive: true }],
  ])('%s there is no switch, and saving does not send the column', async (_, extra) => {
    db.post = { ...POST, ...extra };
    wrap(<BlogTab initialEditId="p" />);
    expect(await screen.findByText('Edit post')).toBeInTheDocument();
    expect(screen.queryByRole('switch', SWITCH)).toBeNull();
    expect('show_comment_archive' in (await save())).toBe(false);
    expect(db.tables).not.toContain('blog_comment_archive');
  });
});

describe('comments from the previous blog on the public post page', () => {
  const open = () => wrap(<Routes><Route path="/blog/:slug" element={<BlogPost />} /></Routes>);

  it('are shown under an imported post', async () => {
    db.post = { ...POST, import_source_id: 'g', show_comment_archive: true };
    open();
    expect(await screen.findByText('An old comment')).toBeInTheDocument();
  });

  it.each([
    ['before the migration', { import_source_id: 'g' }],
    ['when switched off on the post', { import_source_id: 'g', show_comment_archive: false }],
    ['on a post that was not imported', { import_source_id: null, show_comment_archive: true }],
  ])('are not even asked for %s', async (_, extra) => {
    db.post = { ...POST, ...extra };
    open();
    expect(await screen.findByRole('heading', { name: 'T' })).toBeInTheDocument();
    expect(db.tables).not.toContain('blog_comment_archive');
  });
});
