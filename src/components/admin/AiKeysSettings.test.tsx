import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const db = vi.hoisted(() => ({ rpc: vi.fn(), del: vi.fn(), select: vi.fn(), rows: [] as unknown[], error: null as unknown, log: null as unknown[] | null, titles: [] as unknown[] }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: (table: string) => ({
    select: (c: string) => {
      if (table === 'mcp_change_log') {
        const answer = db.log ? { data: db.log, error: null } : { data: null, error: { code: 'PGRST205', message: 'no table' } };
        return { order: () => ({ limit: async () => answer }) };
      }
      if (table !== 'design_mcp_keys') return { in: async (_: string, ids: string[]) => ({ data: db.titles.filter((r) => ids.includes((r as { id: string }).id)), error: null }) };
      db.select(c); const error = c.includes('_level') ? db.error : null; return { order: async () => ({ data: error ? null : db.rows, error }) };
    },
    delete: () => ({ eq: async (c: string, v: string) => { db.del(c, v); return { data: null, error: null }; } }),
  }),
  rpc: db.rpc,
} }));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ siteUrl: 'https://www.school.test' }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));

// Radix (the checkbox) needs ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

import { AiKeysSettings } from './AiKeysSettings';
import { AREA_LEVELS, dateInDays, endOfDay, parseAiKey } from '@/lib/aiKeys';

const KEY = `mcp_${'ab'.repeat(32)}`;
const row = (over = {}) => ({
  id: 'k1', name: 'Claude', expires_at: '2099-01-01T00:00:00Z', last_used_at: null,
  courses_level: 'none', blog_level: 'read', pages_level: 'none', design_level: 'draft', read_unpublished: false, ...over,
});
const show = () => render(
  <QueryClientProvider client={new QueryClient()}><AiKeysSettings /></QueryClientProvider>,
);
const field = (name: string) => screen.getByLabelText(name) as HTMLSelectElement;

describe('AiKeysSettings', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    db.rows = []; db.error = null; db.log = null; db.titles = [];
    db.rpc.mockResolvedValue({ data: KEY, error: null });
  });

  it('offers only the levels that exist, and starts at no access with the checkbox off', () => {
    show();
    const options = (name: string) => [...field(name).options].map((o) => o.text);
    expect(options('Courses')).toEqual(['No access', 'Read']);
    for (const area of ['Blog', 'Pages', 'Design']) expect(options(area)).toEqual(['No access', 'Read', 'Read and leave drafts']);
    for (const area of ['Courses', 'Blog', 'Pages', 'Design']) expect(field(area).value).toBe('none');
    expect(screen.getByLabelText('May also read unpublished content')).not.toBeChecked();
    expect(screen.getByText(/sent to the AI service you connect/)).toBeInTheDocument();
    // A key without any access is of no use.
    fireEvent.change(screen.getByLabelText('Name of the key'), { target: { value: 'x' } });
    expect(screen.getByRole('button', { name: 'Create key', hidden: true })).toBeDisabled();
  });

  it('creates a key with the chosen access and shows it once', async () => {
    show();
    fireEvent.change(screen.getByLabelText('Name of the key'), { target: { value: ' Claude ' } });
    fireEvent.change(field('Courses'), { target: { value: 'read' } });
    fireEvent.click(screen.getByLabelText('May also read unpublished content'));
    const date = dateInDays(10);
    fireEvent.change(screen.getByLabelText('Valid until'), { target: { value: date } });
    fireEvent.click(screen.getByRole('button', { name: 'Create key', hidden: true }));
    expect(await screen.findByText(`Bearer ${KEY}`)).toBeInTheDocument();
    // The approved text for the privacy page comes with the key, to fill in and copy.
    expect(screen.getByText(/^We use \[service\] from \[company\] to help us work with the content of this site\./)).toBeInTheDocument();
    expect(db.rpc).toHaveBeenCalledWith('create_mcp_key', {
      p_name: 'Claude', p_expires_at: endOfDay(date), p_courses: 'read', p_blog: 'none', p_pages: 'none', p_design: 'none', p_read_unpublished: true,
    });
    expect(screen.getByText(/\/functions\/v1\/site-mcp$/)).toBeInTheDocument();
    // A name to paste, so that nobody uses the header's name for the connection.
    expect(screen.getByText('school.test MCP')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy: Name of the connector' })).toBeInTheDocument();
    // The form is back to no access for the next key.
    await waitFor(() => expect(field('Courses').value).toBe('none'));
    fireEvent.click(screen.getByRole('button', { name: 'Done, hide the key' }));
    expect(screen.queryByText(`Bearer ${KEY}`)).toBeNull();
  });

  it('lists what each key may do, and changes it', async () => {
    db.rows = [row(), row({ id: 'k2', name: 'Old', expires_at: '2020-01-01T00:00:00Z', last_used_at: '2019-12-01T00:00:00Z', blog_level: 'none', design_level: 'none' })];
    show();
    const list = await screen.findByRole('list', { name: 'Keys' });
    const [claude, old] = within(list).getAllByRole('listitem');
    expect(claude).toHaveTextContent('Blog: Read · Design: Read and leave drafts');
    expect(claude).toHaveTextContent('never used');
    expect(old).toHaveTextContent(/No access.*Expired.*last used/);
    expect(within(old).queryByRole('button', { name: /Change/ })).toBeNull();
    fireEvent.click(within(claude).getByRole('button', { name: 'Change the access of Claude' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Design'), { target: { value: 'none' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(db.rpc).toHaveBeenCalledWith('update_mcp_key', {
      p_key: 'k1', p_courses: 'none', p_blog: 'read', p_pages: 'none', p_design: 'none', p_read_unpublished: false,
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('asks before a key is removed', async () => {
    db.rows = [row()];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the key Claude' }));
    expect(db.del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(db.del).toHaveBeenCalledWith('id', 'k1'));
  });

  it('before the migration has run the old keys can be removed, but not changed or created', async () => {
    db.rows = [{ id: 'k0', name: 'Old', expires_at: '2099-01-01T00:00:00Z', last_used_at: null }];
    db.error = { code: '42703', message: 'column design_mcp_keys.read_unpublished does not exist' };
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('database needs to be updated');
    expect(screen.queryByLabelText('Name of the key')).toBeNull();
    expect(screen.getByRole('listitem')).toHaveTextContent('Design: Read and leave drafts');
    expect(screen.queryByRole('button', { name: /Change/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the key Old' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(db.del).toHaveBeenCalledWith('id', 'k0'));
  });

  it('never asks for the hash; an unknown level counts as no access', () => {
    show();
    expect(db.select.mock.calls[0][0]).not.toMatch(/hash|\*/);
    expect(parseAiKey(row({ blog_level: 'publish', courses_level: undefined, read_unpublished: 'true' }))).toMatchObject({
      levels: { courses: 'none', blog: 'none', pages: 'none', design: 'draft' }, readUnpublished: false,
    });
  });

  it('a database that does not know the level yet is reported as such', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: '23514', message: 'violates check constraint "mcp_keys_blog_level"' } });
    show();
    fireEvent.change(screen.getByLabelText('Name of the key'), { target: { value: 'Claude' } });
    fireEvent.change(field('Blog'), { target: { value: 'draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create key', hidden: true }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('database needs to be updated')));
  });

  it('shows what the keys have changed, and nothing before the migration has run', async () => {
    db.rows = [row()];
    db.log = [
      { id: 'c1', key_id: 'k1', key_name: 'Claude', action: 'copied', kind: 'blog', item_id: 'p1', created_at: '2026-12-25T10:00:00Z' },
      { id: 'c2', key_id: 'k0', key_name: 'Old', action: 'created', kind: 'page', item_id: 'gone', created_at: '2026-12-24T10:00:00Z' },
    ];
    db.titles = [{ id: 'p1', title: 'My post' }];
    show();
    const [first, second] = within(await screen.findByRole('list', { name: 'What the assistants have changed', hidden: true })).getAllByRole('listitem', { hidden: true });
    expect(first).toHaveTextContent(/Left a new blog draft instead of changing a post: My post.*Claude/);
    expect(second).toHaveTextContent(/New page draft: \(deleted\).*Old \(removed\)/);
    cleanup();
    db.log = null;
    show();
    await screen.findByRole('list', { name: 'Keys' });
    expect(screen.queryByText('What the assistants have changed')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the levels are those of the migrations', () => {
    const files = import.meta.glob(['/supabase/migrations/*_mcp_content_keys.sql', '/supabase/migrations/*_mcp_drafts.sql'], { query: '?raw', import: 'default', eager: true });
    const sql = Object.values(files).join('\n');
    for (const [area, levels] of Object.entries(AREA_LEVELS)) {
      expect(sql).toContain(`CHECK (${area}_level IN (${levels.map((l) => `'${l}'`).join(', ')}))`);
    }
  });
});
