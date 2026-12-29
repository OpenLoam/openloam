import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import i18n from '@/i18n';

type Answer = { data: unknown; error: unknown };
const api = vi.hoisted(() => ({ rpc: {} as Record<string, unknown>, pages: [] as unknown[], isAdmin: false }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({ select: () => ({ not: async () => ({ data: api.pages, error: null }) }) }),
    rpc: async (name: string): Promise<Answer> => (name in api.rpc ? { data: api.rpc[name], error: null } : { data: null, error: { code: 'PGRST202' } }),
    storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://db.test/${p}` } }) }) },
  },
}));
const fetchListed = vi.hoisted(() => vi.fn(async (ids: string[]) => ids.map((id) => ({ id, title: `Course ${id}`, slug: id, language: 'en' }))));
vi.mock('@/lib/courses', () => ({ fetchListedCoursesById: fetchListed }));
vi.mock('@/lib/blogRedirects', () => ({ lookupRedirect: async () => null }));
vi.mock('@/components/CourseCard', () => ({ CourseCard: ({ course }: { course: { title: string } }) => <h3>{course.title}</h3> }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/PoweredBy', () => ({ PoweredBy: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: api.isAdmin, loading: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ siteUrl: 'https://school.test', ownerName: 'School' }) }));

import { CourseInstructors } from '@/components/instructors/CourseInstructors';
import InstructorPage from './InstructorPage';
import Instructors from './Instructors';
import NotFound from './NotFound';

const ina = {
  slug: 'ina', display_name: 'Ina', bio: 'Hej <b>du</b>', language: 'sv', photo_path: null,
  website_url: 'https://example.com/', social_links: ['https://www.linkedin.com/in/ina', 'javascript:alert(1)'], course_ids: ['c1'],
};
const show = (path: string) => render(
  <HelmetProvider><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/en/instructors" element={<Instructors />} />
    <Route path="/en/instructors/:slug" element={<InstructorPage />} />
    <Route path="/course" element={<><p>Course page</p><CourseInstructors courseId="c1" /></>} />
    <Route path="*" element={<NotFound />} />
  </Routes></MemoryRouter></QueryClientProvider></HelmetProvider>,
);

describe('instructor pages', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await i18n.changeLanguage('en');
    api.rpc = {};
    api.pages = [];
    api.isAdmin = false;
  });

  it('shows the text as plain text, safe links only, and the courses the database lists', async () => {
    api.rpc = { get_instructor_page: [ina] };
    show('/en/instructors/ina');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ina' })).toBeTruthy();
    const bio = screen.getByText('Hej <b>du</b>');
    expect(bio.getAttribute('lang')).toBe('sv');
    const links = screen.getAllByRole('link').filter((a) => a.getAttribute('target') === '_blank');
    expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('rel')])).toEqual([
      ['example.com', 'https://example.com/', 'noopener noreferrer'],
      ['LinkedIn', 'https://www.linkedin.com/in/ina', 'noopener noreferrer'],
    ]);
    expect(await screen.findByText('Course c1')).toBeTruthy();
    expect(fetchListed).toHaveBeenCalledWith(['c1']);
    // One address, in the language of the text, whatever language the visitor reads in.
    await waitFor(() => expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe('https://school.test/sv/instructors/ina'));
  });

  it('shows the text in the visitor\'s language when there is one, at an address of its own', async () => {
    const both = { ...ina, bio_translations: { en: 'Hello  you', de: 'Hallo' } };
    api.rpc = { get_instructor_page: [both], get_instructor_pages: [both, { ...ina, slug: 'otto', display_name: 'Otto', bio_translations: { de: 'Hallo' } }] };
    const { unmount } = show('/en/instructors/ina');
    expect((await screen.findByText(/^Hello\s+you$/)).getAttribute('lang')).toBeNull();
    expect(screen.queryByText('Hej <b>du</b>')).toBeNull();
    await waitFor(() => expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe('https://school.test/en/instructors/ina'));
    expect(document.head.querySelector('meta[name=description]')?.getAttribute('content')).toBe('Hello you');
    unmount();
    show('/en/instructors');
    expect((await screen.findByText(/^Hello\s+you$/)).getAttribute('lang')).toBeNull();
    expect(screen.getByText('Hej <b>du</b>').getAttribute('lang')).toBe('sv'); // Otto has none in English
  });

  it('gives the same answer for a page that is off, unknown or before the migration as for any wrong address', async () => {
    const html = async (path: string) => {
      const { container, unmount } = show(path);
      await screen.findByRole('heading', { name: 'Page not found' });
      const result = container.innerHTML;
      unmount();
      return result;
    };
    const wrong = await html('/no-such-page');
    expect(await html('/en/instructors/ina')).toBe(wrong); // no function
    expect(await html('/en/instructors')).toBe(wrong);
    api.rpc = { get_instructor_page: [], get_instructor_pages: [] };
    expect(await html('/en/instructors/ina')).toBe(wrong);
    expect(await html('/en/instructors')).toBe(wrong);
  });

  it('lists the pages that are turned on', async () => {
    api.rpc = { get_instructor_pages: [ina, { ...ina, slug: 'otto', display_name: 'Otto' }] };
    show('/en/instructors');
    expect((await screen.findByRole('heading', { name: 'Otto' })).closest('a')?.getAttribute('href')).toBe('/en/instructors/otto');
    expect(screen.getByRole('heading', { name: 'Ina' })).toBeTruthy();
  });

  const blockVersion = {
    id: 'p1', slug: 'system-instructors', lang: 'en', status: 'published', title: 'Instructors', seo_title: null, seo_description: null,
    og_image_url: null, system_key: 'instructors',
    blocks: { v: 1, blocks: [{ id: 'b1', type: 'hero', props: { title: 'Meet the team' } }, { id: 'b2', type: 'pageContent', props: {} }] },
  };

  it('shows the block version with the list where its block is', async () => {
    api.rpc = { get_instructor_pages: [ina] };
    api.pages = [blockVersion];
    show('/en/instructors');
    expect(await screen.findByRole('heading', { level: 1, name: 'Meet the team' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Ina' }).closest('a')?.getAttribute('href')).toBe('/en/instructors/ina');
  });

  it('keeps the block version from visitors while no page is on, but shows it to an admin with a note', async () => {
    api.rpc = { get_instructor_pages: [] };
    api.pages = [blockVersion];
    const { unmount } = show('/en/instructors');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.queryByText('Meet the team')).toBeNull();
    unmount();
    api.isAdmin = true;
    show('/en/instructors');
    expect(await screen.findByRole('heading', { level: 1, name: 'Meet the team' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('No instructor has turned on their page yet');
  });

  it('names the instructors on the course page, and shows nothing when there are none', async () => {
    api.rpc = { get_course_instructor_pages: [{ slug: 'ina', display_name: 'Ina' }, { slug: 'otto', display_name: 'Otto' }] };
    const { unmount } = show('/course');
    expect((await screen.findByRole('link', { name: 'Otto' })).getAttribute('href')).toBe('/en/instructors/otto');
    expect(screen.getByText(/^Instructors:/)).toBeTruthy();
    unmount();
    api.rpc = {};
    const { container } = show('/course');
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe('<p>Course page</p>');
  });
});
