import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  error: null as { code: string; message: string } | null,
  setting: null as string | null,
  deleted: [] as string[],
  saved: [] as Record<string, unknown>[],
  /** Rows given out per request to the archive, and whether the full list fails. */
  served: [] as number[],
  failFull: false,
}));
vi.mock('@/integrations/supabase/client', () => {
  const builder = (table: string) => {
    let removing = false;
    let max = Infinity;
    let full = false;
    const result = () => {
      if (table === 'admin_settings') return { data: db.setting === null ? null : { value: db.setting }, error: null };
      if (removing) return { data: [{ id: 'x' }], error: null };
      if (full && db.failFull) return { data: null, error: { code: '500', message: 'boom' } };
      const data = db.rows.slice(0, max);
      db.served.push(data.length);
      return { data, error: db.error, count: db.rows.length };
    };
    const b = {
      select: () => b, order: () => b, limit: (n: number) => { max = n; return b; }, range: () => { full = true; return b; }, ilike: () => b, maybeSingle: () => b,
      eq: (_: string, v: string) => { if (removing) db.deleted.push(v); return b; },
      delete: () => { removing = true; return b; },
      upsert: async (row: Record<string, unknown>) => { db.saved.push(row); return { error: null }; },
      then: (ok: (v: unknown) => void, no: (e: unknown) => void) => Promise.resolve(result()).then(ok, no),
    };
    return b;
  };
  return { supabase: { from: builder } };
});

import { CommentArchive } from './CommentArchive';
import { ArchivedCommentList, BlogCommentArchiveButton } from './admin/blog/BlogCommentArchive';

const row = (id: string, over = {}) => ({ id, post_id: 'p', parent_id: null, posted_at: '2019-05-02T08:00:00Z', body: `text ${id}`, role: 'reader', blog_posts: { title: 'The post' }, ...over });
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(async () => {
  Object.assign(db, { rows: [], error: null, setting: null, deleted: [], saved: [], served: [], failFull: false });
  await i18n.changeLanguage('en');
});

describe('CommentArchive on the public page', () => {
  it('shows role and date, replies under their comment, and markup as text', async () => {
    db.rows = [row('a', { body: '<img src=x onerror=alert(1)>\nsecond line' }), row('b', { parent_id: 'a', role: 'author' })];
    const { container } = wrap(<CommentArchive postId="p" isAdmin={false} />);
    expect(await screen.findByRole('heading', { name: 'Comments from the previous blog' })).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
    expect(screen.getByText('Reader')).toBeInTheDocument();
    expect(within(container.querySelector('li li') as HTMLElement).getByText('The author')).toBeInTheDocument();
    expect(container.querySelector('time')).toHaveAttribute('dateTime', '2019-05-02T08:00:00Z');
  });

  it('fetches a short archive in one request', async () => {
    db.rows = Array.from({ length: 5 }, (_, i) => row(String(i)));
    wrap(<CommentArchive postId="p" isAdmin={false} />);
    expect(await screen.findByText('text 4')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    await settle();
    expect(db.served).toEqual([5]);
  });

  it('starts collapsed when there are many, and fetches the rest only when opened', async () => {
    db.rows = Array.from({ length: 60 }, (_, i) => row(String(i)));
    wrap(<CommentArchive postId="p" isAdmin={false} />);
    const button = await screen.findByRole('button', { name: 'Show 60 comments' });
    expect(screen.queryByText('text 0')).toBeNull();
    await settle();
    expect(db.served).toEqual([5]);
    fireEvent.click(button);
    expect(screen.getByRole('status')).toHaveTextContent('Loading the comments');
    expect(await screen.findByText('text 59')).toBeInTheDocument();
    expect(db.served).toEqual([5, 60]);
    expect(screen.getByRole('button', { name: 'Hide the comments' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('says so when the full list cannot be fetched, and can try again', async () => {
    db.rows = Array.from({ length: 6 }, (_, i) => row(String(i)));
    db.failFull = true;
    wrap(<CommentArchive postId="p" isAdmin={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show 6 comments' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The comments could not be loaded.');
    db.failFull = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('text 5')).toBeInTheDocument();
  });

  it('draws nothing without comments or without the table', async () => {
    const empty = wrap(<CommentArchive postId="p" isAdmin={false} />);
    await settle();
    expect(empty.container).toBeEmptyDOMElement();
    db.error = { code: 'PGRST205', message: 'Could not find the table' };
    const old = wrap(<CommentArchive postId="q" isAdmin />);
    await settle();
    expect(old.container).toBeEmptyDOMElement();
  });

  it('admin, who can always read the rows, sees the page as a visitor does when the site switch is off', async () => {
    db.rows = [row('a')];
    db.setting = '{"v":1,"enabled":false}';
    const off = wrap(<CommentArchive postId="p" isAdmin />);
    await settle();
    expect(off.container).toBeEmptyDOMElement();
    db.setting = null;
    wrap(<CommentArchive postId="p" isAdmin />);
    expect(await screen.findByText('text a')).toBeInTheDocument();
  });
});

describe('the archive in Admin → Blog', () => {
  it('deletes one comment, only after the confirmation', async () => {
    db.rows = [row('a')];
    wrap(<ArchivedCommentList />);
    expect(await screen.findByText(/The post/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete the comment' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('text a')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(db.deleted).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete the comment' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete the comment' }));
    await waitFor(() => expect(db.deleted).toEqual(['a']));
  });

  it('switches the archive off for the whole site', async () => {
    wrap(<BlogCommentArchiveButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Old comments' }));
    const box = await screen.findByRole('checkbox', { name: 'Show comments from the previous blog' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(db.saved).toHaveLength(1));
    expect(db.saved[0]).toMatchObject({ key: 'blog_comment_archive', value: '{"v":1,"enabled":false}' });
  });

  it('says so when the migration has not been run', async () => {
    db.error = { code: 'PGRST205', message: 'Could not find the table' };
    wrap(<ArchivedCommentList />);
    expect(await screen.findByText(/The database is not updated/)).toBeInTheDocument();
  });
});
