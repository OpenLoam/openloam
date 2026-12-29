import { useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const db = vi.hoisted(() => ({ rows: {} as Record<string, unknown[]>, reads: [] as string[], fail: '' }));
const site = vi.hoisted(() => ({ siteUrl: '' }));
const auth = vi.hoisted(() => ({ isAdmin: true }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain = {
        select: () => chain, is: () => chain, order: () => chain,
        range: async () => {
          db.reads.push(table);
          return table === db.fail ? { data: null, error: { message: 'no' } } : { data: db.rows[table] ?? [], error: null };
        },
      };
      return chain;
    },
  },
}));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => site }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isPathEnabled: (p: string) => !p.startsWith('/en/services') }) }));
vi.mock('@/hooks/useHasInstructorPages', () => ({ useHasInstructorPages: () => false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));

import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { LinkField } from './LinkField';
import { LinkLanguageContext } from './linkLanguage';

const later = new Date(Date.now() + 86_400_000).toISOString();

function Field({ start = '', lang = 'en', absolute, more }: { start?: string; lang?: string; absolute?: boolean; more?: string }) {
  const [value, setValue] = useState(start);
  return (
    <LinkLanguageContext.Provider value={lang}>
      <label htmlFor="link">Button link</label>
      <LinkField id="link" label="Button link" value={value} onChange={setValue} absolute={absolute} />
      {more !== undefined && <LinkField id="link2" label="Other" value={more} onChange={() => {}} />}
    </LinkLanguageContext.Provider>
  );
}
const show = (props: Parameters<typeof Field>[0] = {}) => render(
  <QueryClientProvider client={new QueryClient()}><Field {...props} /></QueryClientProvider>,
);
const input = () => screen.getByLabelText('Button link') as HTMLInputElement;
const status = () => document.getElementById('link-target')!;
const openPicker = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Choose a page: Button link' }));
  const search = await screen.findByPlaceholderText('Search for a page');
  await waitFor(() => expect(screen.queryByText('Loading the pages…')).toBeNull());
  return search;
};
const group = (name: string) => screen.getByRole('group', { name });

describe('LinkField', () => {
  beforeAll(() => {
    // Not in jsdom; the list needs them.
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView = () => {};
  });
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    auth.isAdmin = true;
    site.siteUrl = 'https://site.example';
    db.reads = [];
    db.fail = '';
    db.rows = {
      pages: [
        { slug: 'more', lang: 'sv', title: 'Mer om oss', status: 'published' },
        { slug: 'more', lang: 'en', title: 'More about us', status: 'published' },
        { slug: 'plan', lang: 'sv', title: 'Planen', status: 'draft' },
      ],
      courses: [{ slug: 'garden', title: 'Garden course', language: 'en', is_published: true }],
      services: [{ slug: 'talk', title: 'Samtal', title_en: 'Talk', is_published: true }],
      blog_posts: [{ slug: 'hello', title: 'Hello garden', lang: 'en', is_published: true }],
      campaigns: [
        { slug: 'spring', title: 'Vår', title_en: 'Spring', status: 'active', ends_at: later },
        { slug: 'old', title: 'Old campaign', title_en: null, status: 'active', ends_at: '2020-01-01T00:00:00Z' },
      ],
    };
  });

  it('reads nothing until the list is opened, and then lists the pages by type', async () => {
    show();
    expect(db.reads).toEqual([]);
    await openPicker();
    expect([...db.reads].sort()).toEqual(['blog_posts', 'campaigns', 'courses', 'pages', 'services']);
    expect(within(group('Site pages')).getByText('Contact')).toBeInTheDocument();
    expect(within(group('Own pages')).getByText('More about us')).toBeInTheDocument();
    expect(within(group('Own pages')).getByRole('option', { name: /Planen/ })).toHaveTextContent('Draft · Svenska');
    expect(within(group('Services')).getByRole('option', { name: /Talk/ })).toHaveTextContent('module off');
    expect(within(group('Active campaigns')).getAllByRole('option')).toHaveLength(1);
    expect(screen.queryByText('Instructors')).toBeNull();
  });

  it('search, arrow keys and Enter choose a page, in the language of the page being edited', async () => {
    show({ lang: 'sv' });
    const search = await openPicker();
    fireEvent.change(search, { target: { value: 'garden' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('/sv/courses/garden'), expect.stringContaining('/sv/blog/hello'),
    ]);
    await waitFor(() => expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true'));
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true'));
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(input().value).toBe('/sv/blog/hello');
    await waitFor(() => expect(status()).toHaveTextContent('Blog post: Hello garden'));
    expect(input()).toHaveAttribute('aria-describedby', 'link-target');
    // The chosen one is marked the next time.
    await openPicker();
    expect(screen.getByRole('option', { name: /Hello garden/ })).toHaveTextContent('(chosen)');
  });

  it('gives the full address for emails, and recognises it', async () => {
    show({ absolute: true });
    await openPicker();
    fireEvent.click(screen.getByRole('option', { name: /Garden course/ }));
    expect(input().value).toBe('https://site.example/en/courses/garden');
    await waitFor(() => expect(status()).toHaveTextContent('Course: Garden course'));
  });

  it.each(['https://example.com', ''])('the site address "%s" is not a real one: the address in use is taken instead', async (siteUrl) => {
    site.siteUrl = siteUrl;
    show({ absolute: true });
    await openPicker();
    fireEvent.click(screen.getByRole('option', { name: /Garden course/ }));
    expect(input().value).toBe(`${window.location.origin}/en/courses/garden`);
  });

  it('Esc closes the list, and not the dialog around it', async () => {
    const onOpenChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent aria-describedby={undefined}><DialogTitle>Lesson</DialogTitle><Field /></DialogContent>
        </Dialog>
      </QueryClientProvider>,
    );
    const search = await openPicker();
    fireEvent.keyDown(search, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByPlaceholderText('Search for a page')).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(input()).toBeInTheDocument();
    // The next one is for the dialog.
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it.each([
    ['/en/page/plan', 'The page is a draft'],
    ['/en/page/gone', 'There is no page at this address'],
    ['/en/services/talk', 'module that is turned off'],
    ['/en/campaign/old', 'The campaign is not active'],
  ])('warns about %s', async (start, text) => {
    show({ start });
    await waitFor(() => expect(status()).toHaveTextContent(text));
  });

  it('an instructor, who does not see others\' drafts, is told that the page may be one', async () => {
    auth.isAdmin = false;
    show({ start: '/en/page/gone' });
    await waitFor(() => expect(status()).toHaveTextContent('may be a draft'));
  });

  it('several links of the same type cost one query, and other links none', async () => {
    show({ start: '/en/courses/garden', more: '/sv/courses/gone' });
    await waitFor(() => expect(document.getElementById('link2-target')).toHaveTextContent('There is no page'));
    expect(db.reads).toEqual(['courses']);
    db.reads = [];
    show({ start: 'https://other.example/en/page/x', more: '/en/contact' });
    expect(db.reads).toEqual([]);
  });

  it('a list that could not be read is said to be so, and no link is called broken for it', async () => {
    db.fail = 'courses';
    show({ start: '/en/courses/garden' });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a page: Button link' }));
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('Could not be loaded: Courses');
    expect(status()).toHaveTextContent('');
  });
});
