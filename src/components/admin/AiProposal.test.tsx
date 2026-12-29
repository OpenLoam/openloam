import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

// A change that an AI assistant proposes to an existing page or post: shown next to what is saved, applied as
// an ordinary edit, and never saved over a version that it was not compared with.
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => true, isPathEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useCampaign', () => ({ useCampaign: () => ({ data: null, isError: false }) }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: ({ content, onChange }: { content: string; onChange: (v: string) => void }) => <textarea data-testid="text" value={content} onChange={(e) => onChange(e.target.value)} /> }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

type Row = Record<string, unknown>;
const V1 = '2026-12-28T10:00:00.123456+00:00';
/** A small database: rows by table, equality filters, and a log of what is written. */
const db = vi.hoisted(() => ({ tables: {} as Record<string, unknown>, writes: [] as unknown[], insertError: null as unknown, hold: null as Promise<void> | null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (table: string) => {
      const found = db.tables[table];
      let rows = (Array.isArray(found) ? found : []) as Row[];
      let write: { op: string; table: string; row?: Row } | null = null;
      const run = () => {
        if (found && !Array.isArray(found)) return { data: null, error: found };
        if (!write) return { data: structuredClone(rows), error: null };
        if (write.op === 'insert' && db.insertError) return { data: null, error: db.insertError };
        db.writes.push(rows.length || write.op === 'insert' ? { ...write } : { ...write, op: `${write.op} nothing` });
        if (write.op === 'update') rows.forEach((r) => Object.assign(r, write!.row, { updated_at: '2026-12-28T12:00:00+00:00' }));
        if (write.op === 'insert') rows = [{ id: 'new', updated_at: '2026-12-28T12:00:00+00:00' }];
        if (write.op === 'delete') db.tables[table] = (found as Row[] ?? []).filter((r) => !rows.includes(r));
        return { data: structuredClone(rows), error: null };
      };
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'order', 'in', 'not', 'limit']) chain[m] = () => chain;
      chain.eq = (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return chain; };
      for (const op of ['update', 'insert', 'delete']) chain[op] = (row?: Row) => { write = { op, table, row }; return chain; };
      const one = async () => { if (write) await db.hold; const { data, error } = run(); return error ? { data: null, error } : data!.length ? { data: data![0], error: null } : { data: null, error: { code: 'PGRST116', message: '0 rows' } }; };
      chain.single = one;
      chain.maybeSingle = async () => ({ data: null, error: null });
      chain.then = (ok: (v: unknown) => unknown, no: () => unknown) => Promise.resolve(write ? db.hold : null).then(run).then(ok, no);
      return chain;
    },
  },
}));

import { BlogTab } from './BlogTab';
import { PagesTab } from './pages/PagesTab';

const show = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const click = async (name: string | RegExp) => fireEvent.click(await button(name));
const panel = () => screen.findByRole('region', { name: 'Proposed change from an AI assistant' });
const blocks = (heading: string, more: unknown[] = []) => ({ v: 2, blocks: [{ id: 'b1', type: 'cta', props: { heading } }, ...more] });
const FILM = { id: 'f', type: 'video', props: { url: 'https://vimeo.com/123456789', title: 'Film' } };
const page = (over: Row = {}): Row => ({
  id: 'p1', title: 'Page', slug: 'page', lang: 'sv', status: 'published', updated_at: V1, system_key: null, campaign_id: null,
  seo_title: null, seo_description: null, og_image_url: null, blocks: blocks('Old', [FILM]), ...over,
});
const fields = ({ title, lang, seo_title, seo_description, blocks: b }: Row) => ({ title, lang, seo_title, seo_description, blocks: b });
const proposal = (over: Row = {}): Row => ({
  id: 'x1', page_id: 'p1', blog_post_id: null, lang: 'sv', key_name: 'Claude', note: 'A better heading.', created_at: '2026-12-28T10:00:00Z',
  base: fields(page()), content: { title: 'Page', seo_title: null, seo_description: null, blocks: blocks('New') }, ...over,
});
const written = () => (db.writes as { op: string; table: string; row?: Row }[]).map((w) => `${w.op} ${w.table}`);

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.clearAllMocks();
  db.writes = [];
  db.insertError = null;
  db.hold = null;
  db.tables = { pages: [page()], mcp_proposals: [proposal()], mcp_drafts: [] };
});

describe('a proposal for a page', () => {
  const open = async () => { show(<PagesTab />); await click('Edit Page'); return within(await panel()); };

  it('is marked in the list, and the editor shows what is different', async () => {
    show(<PagesTab />);
    expect(await screen.findByText('AI proposal')).toBeInTheDocument();
    await click('Edit Page');
    const p = within(await panel());
    expect(await p.findByText('A better heading.')).toBeInTheDocument();
    expect(p.getByText(/From Claude/)).toBeInTheDocument();
    expect(p.getByText('Old').tagName).toBe('DEL');
    expect(p.getByText('New').tagName).toBe('INS');
    expect(p.getByText('Removed')).toBeInTheDocument();
    expect(p.getByText(/takes away a film/)).toBeInTheDocument();
    expect(p.queryByText(/has changed this after/)).toBeNull();
    expect(db.writes).toEqual([]);
  });

  it('Apply only fills in the editor; saving publishes it with the version check and removes the proposal', async () => {
    await open();
    await click('Apply');
    expect(await screen.findByText(/nothing is saved yet/)).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    await click('Save and publish');
    await waitFor(() => expect(written()).toEqual(['update pages', 'delete mcp_proposals']));
    expect((db.tables.pages as Row[])[0]).toMatchObject({ status: 'published', blocks: { blocks: [{ id: 'b1', props: { heading: 'New' } }] } });
    expect(db.tables.mcp_proposals).toEqual([]);
    await waitFor(() => expect(screen.queryByRole('region', { name: /Proposed change/ })).toBeNull());
  });

  it('undo takes it back, and then it is still waiting after a save', async () => {
    await open();
    await click('Apply');
    await screen.findByText(/nothing is saved yet/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Undo' })[0]);
    expect(await button('Apply')).toBeEnabled();
    await click('Save and publish');
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(written()).toEqual(['update pages']);
  });

  const undo = () => fireEvent.click(screen.getAllByRole('button', { name: 'Undo' })[0]);
  const write = (value: string) => fireEvent.change(screen.getAllByLabelText('Heading')[0], { target: { value } });
  const publish = async () => { toast.success.mockClear(); await click('Save and publish'); await waitFor(() => expect(toast.success).toHaveBeenCalled()); };

  it('undone, and then an edit of the admin\'s own is saved: it is still waiting', async () => {
    await open();
    await click('Apply');
    await screen.findByText(/nothing is saved yet/);
    undo();
    write('Mine');
    expect(await button('Apply')).toBeDisabled();
    await publish();
    expect(written()).toEqual(['update pages']);
    expect((db.tables.pages as Row[])[0]).toMatchObject({ blocks: { blocks: [{ props: { heading: 'Mine' } }, { id: 'f' }] } });
    expect(db.tables.mcp_proposals).toHaveLength(1);
  });

  it('changed after it was applied, also more times than the history holds: it is used', async () => {
    await open();
    await click('Apply');
    await screen.findByText(/nothing is saved yet/);
    const clock = vi.spyOn(Date, 'now');
    for (let i = 1; i <= 105; i++) { clock.mockReturnValue(Date.parse('2030-01-01') + i * 60_000); write(`Mine ${i}`); }
    clock.mockRestore();
    await publish();
    expect(written()).toEqual(['update pages', 'delete mcp_proposals']);
  });

  it('cannot be applied while something else is being saved', async () => {
    await open();
    let finish = () => {};
    db.hold = new Promise((r) => { finish = r; });
    fireEvent.click(await button('Save and publish'));
    expect(await button('Apply')).toBeDisabled();
    finish();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(await button('Apply')).toBeEnabled();
    expect(db.tables.mcp_proposals).toHaveLength(1);
  });

  it('is not saved over a version that is newer than the one it was compared with', async () => {
    await open();
    await click('Apply');
    (db.tables.pages as Row[])[0].updated_at = '2026-12-28T11:00:00+00:00';
    await click('Save and publish');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('newer version'), expect.anything()));
    expect(written()).toEqual(['update nothing pages']);
    expect(db.tables.mcp_proposals).toHaveLength(1);
  });

  it('says when the page has changed since it was made', async () => {
    (db.tables.pages as Row[])[0] = page({ seo_title: 'Written later' });
    const p = await open();
    expect(await p.findByText(/has changed this after the proposal was made/)).toBeInTheDocument();
    expect(p.getByText('Written later').tagName).toBe('DEL');
    expect(p.getByRole('button', { name: 'Apply anyway' })).toBeInTheDocument();
  });

  it('is not applied over unsaved changes', async () => {
    await open();
    fireEvent.change(screen.getAllByLabelText('Heading')[0], { target: { value: 'Mine' } });
    expect(await button('Apply')).toBeDisabled();
    expect(screen.getByText(/You have unsaved changes. Save or undo/)).toBeInTheDocument();
  });

  it('the checks before publishing apply', async () => {
    db.tables.mcp_proposals = [proposal({ content: { title: 'Page', seo_title: null, seo_description: null, blocks: { v: 2, blocks: [{ id: 'i', type: 'imageText', props: { image: 'https://x.test/a.png' } }] } } })];
    await open();
    await click('Apply');
    await screen.findByText(/nothing is saved yet/);
    expect(await button('Save and publish')).toBeDisabled();
  });

  it('Discard asks first, and leaves the page alone', async () => {
    await open();
    await click('Discard');
    const dialog = await screen.findByRole('alertdialog');
    expect(db.writes).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(written()).toEqual(['delete mcp_proposals']));
    await waitFor(() => expect(screen.queryByRole('region', { name: /Proposed change/ })).toBeNull());
  });

  it('one that is gone when it is opened says so', async () => {
    show(<PagesTab />);
    await screen.findByText('AI proposal');
    db.tables.mcp_proposals = [];
    await click('Edit Page');
    expect(await screen.findByText(/no longer here/)).toBeInTheDocument();
  });

  it('deleting the page says that the proposal goes with it', async () => {
    show(<PagesTab />);
    await screen.findByText('AI proposal');
    await click('Delete page Page');
    expect(await screen.findByText(/proposals from an AI assistant for it are deleted too/)).toBeInTheDocument();
  });
});

describe('a proposed language version', () => {
  const start = page({ title: 'Start', slug: 'system-start', system_key: 'start', og_image_url: 'https://x.test/og.png' });
  const english = proposal({ lang: 'en', base: fields(start), content: { title: 'Home', seo_title: null, seo_description: null, blocks: blocks('Hello', [FILM]) } });

  it('creates the missing version of a built-in page when it is saved', async () => {
    db.tables = { pages: [start], mcp_proposals: [english] };
    show(<PagesTab />);
    await click(/^Review proposal: .*\(EN\)$/);
    const p = within(await panel());
    expect(await p.findByText(/does not exist in English yet/)).toBeInTheDocument();
    expect(p.getByText('Hello').tagName).toBe('INS');
    await click('Apply');
    await click('Save draft');
    await waitFor(() => expect(written()).toEqual(['insert pages', 'delete mcp_proposals']));
    expect((db.writes[0] as { row: Row }).row).toMatchObject({ title: 'Home', slug: 'system-start', lang: 'en', system_key: 'start', status: 'draft', og_image_url: 'https://x.test/og.png' });
  });

  it('if the version exists it is shown there, with a warning that everything is replaced', async () => {
    db.tables = { pages: [page(), page({ id: 'p2', title: 'English', lang: 'en', blocks: blocks('Mine') })], mcp_proposals: [proposal({ lang: 'en' })] };
    show(<PagesTab />);
    expect(await screen.findByText('AI proposal')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Review proposal/ })).toBeNull();
    await click('Edit English');
    const p = within(await panel());
    expect(await p.findByText(/everything on this page is replaced/)).toBeInTheDocument();
    expect(p.getByRole('button', { name: 'Apply anyway' })).toBeInTheDocument();
  });

  it('created by somebody else meanwhile: nothing is lost', async () => {
    db.tables = { pages: [page()], mcp_proposals: [proposal({ lang: 'en' })] };
    db.insertError = { code: '23505', message: 'duplicate' };
    show(<PagesTab />);
    await click(/^Review proposal: Page \(EN\)$/);
    await click('Apply');
    await click('Save draft');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('just been created in this language'), expect.anything()));
    expect(db.tables.mcp_proposals).toHaveLength(1);
  });
});

describe('a proposal for a blog post', () => {
  const post = (over: Row = {}): Row => ({
    id: 'b1', title: 'Post', slug: 'post', excerpt: null, body: '<p>Old</p>', is_published: true, published_at: '2026-01-01', scheduled_publish_at: null, scheduled_unpublish_at: null,
    lang: 'en', updated_at: V1, video_url: 'https://vimeo.com/123456789', cover_image_url: 'https://x.test/c.png', blog_post_tags: [], ...over,
  });
  beforeEach(() => {
    db.tables = { blog_posts: [post()], mcp_drafts: [], mcp_proposals: [proposal({ page_id: null, blog_post_id: 'b1', lang: 'en', base: { title: 'Post', lang: 'en', excerpt: null, body: '<p>Old</p>' }, content: { title: 'Post 2', excerpt: 'E', body: '<p>New</p>' } })] };
  });
  const open = async () => { show(<BlogTab />); await screen.findByText('AI proposal'); await click('Edit post: Post'); return within(await panel()); };

  it('is compared, applied to the form and saved; film and cover stay', async () => {
    const p = await open();
    expect((await p.findAllByText('New')).some((e) => e.tagName === 'INS')).toBe(true);
    fireEvent.click(p.getByRole('button', { name: 'Apply' }));
    expect(screen.getByTestId('text')).toHaveValue('<p>New</p>');
    expect(await screen.findByText(/nothing is saved yet/)).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    await click('Save');
    await waitFor(() => expect(written().slice(0, 2)).toEqual(['update blog_posts', 'delete mcp_proposals']));
    expect((db.tables.blog_posts as Row[])[0]).toMatchObject({ title: 'Post 2', slug: 'post', excerpt: 'E', body: '<p>New</p>', is_published: true, video_url: 'https://vimeo.com/123456789', cover_image_url: 'https://x.test/c.png' });
  });

  it('taken back by hand, and then an edit of the admin\'s own is saved: it is still waiting', async () => {
    const p = await open();
    fireEvent.click(await p.findByRole('button', { name: 'Apply' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByDisplayValue('Post 2'), { target: { value: 'Post' } });
    fireEvent.change(dialog.getByDisplayValue('E'), { target: { value: '' } });
    expect(screen.getByText(/nothing is saved yet/)).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('text'), { target: { value: '<p>Old</p>' } });
    await waitFor(() => expect(screen.queryByText(/nothing is saved yet/)).toBeNull());
    fireEvent.change(dialog.getByDisplayValue('Post'), { target: { value: 'Mine' } });
    await click('Save');
    await waitFor(() => expect((db.tables.blog_posts as Row[])[0].title).toBe('Mine'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(db.tables.mcp_proposals).toHaveLength(1);
  });

  it('cannot be applied while something else is being saved', async () => {
    const p = await open();
    expect(await p.findByRole('button', { name: 'Apply' })).toBeEnabled();
    let finish = () => {};
    db.hold = new Promise((r) => { finish = r; });
    await click('Save');
    expect(p.getByRole('button', { name: 'Apply' })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(db.tables.mcp_proposals).toHaveLength(1);
  });

  it('is not saved over a newer version, and an ordinary save leaves it waiting', async () => {
    const p = await open();
    fireEvent.click(await p.findByRole('button', { name: 'Apply' }));
    (db.tables.blog_posts as Row[])[0].updated_at = '2026-12-28T11:00:00+00:00';
    await click('Save');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('newer version'), expect.anything()));
    expect(db.tables.mcp_proposals).toHaveLength(1);
    cleanup();
    db.writes = [];
    await open();
    await click('Save');
    await waitFor(() => expect(written()).toContain('update blog_posts'));
    expect(db.tables.mcp_proposals).toHaveLength(1);
  });
});

describe('without the table', () => {
  it('before the migration nothing is marked; when the check fails it says so, and the lists work', async () => {
    for (const [error, alerts] of [[{ code: 'PGRST205', message: 'no table' }, 0], [{ code: '500', message: 'down' }, 1]] as const) {
      db.tables.mcp_proposals = error;
      show(<PagesTab />);
      expect(await screen.findByText('Page')).toBeInTheDocument();
      if (alerts) expect(await screen.findByRole('alert')).toHaveTextContent('Could not check whether');
      else await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      await click('Edit Page');
      expect(await button('Save and publish')).toBeInTheDocument();
      expect(screen.queryByText('Proposed change from an AI assistant')).toBeNull();
      cleanup();
    }
  });
});
