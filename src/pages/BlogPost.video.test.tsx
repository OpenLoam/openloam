import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import i18n from '@/i18n';
import BlogPost from './BlogPost';

// The film at the top of a post: YouTube too, private Vimeo films with their code, and nothing from a service before the click.
const post = vi.hoisted(() => ({
  id: 'p', slug: 'hello', title: 'Hello', body: '<p>Text</p>', excerpt: null, lang: 'en', is_published: true, published_at: null,
  created_at: '2026-12-01T10:00:00+00:00', cover_image_url: null, video_url: '', discord_url: null, blog_post_tags: [],
}));
vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['from', 'select', 'eq']) chain[m] = () => chain;
  chain.single = async () => ({ data: { ...post }, error: null });
  return { supabase: chain };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: false, loading: false }) }));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ siteUrl: 'https://school.test', ownerName: 'School' }) }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/ShareButtons', () => ({ ShareButtons: () => null }));

async function show(address: string) {
  await i18n.changeLanguage('en');
  post.video_url = address;
  const view = render(
    <HelmetProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/blog/hello']}>
      <Routes><Route path="/blog/:slug" element={<BlogPost />} /></Routes>
    </MemoryRouter></QueryClientProvider></HelmetProvider>,
  );
  await screen.findByRole('heading', { name: 'Hello' });
  return () => view.container.querySelector('iframe');
}
afterEach(cleanup);

describe('the film at the top of a blog post', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'],
    ['https://vimeo.com/123456789/0a1b2c3d4e', 'https://player.vimeo.com/video/123456789?h=0a1b2c3d4e&color=8b7355&title=0&byline=0&portrait=0&dnt=1'],
  ])('%s loads after a click, without autoplay', async (address, src) => {
    const iframe = await show(address);
    expect(iframe()).toBeNull();
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(iframe()).toHaveAttribute('src', src);
    expect(iframe()!.getAttribute('allow')).not.toContain('autoplay');
  });

  it('Bunny loads at once, and an unknown address shows nothing', async () => {
    const BUNNY = 'https://player.mediadelivery.net/embed/12345/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
    expect((await show(BUNNY))()).toHaveAttribute('src', `${BUNNY}?autoplay=false&preload=false`);
    cleanup();
    const iframe = await show('https://evil.test/youtube.com/embed/x');
    expect(iframe()).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
  });
});
