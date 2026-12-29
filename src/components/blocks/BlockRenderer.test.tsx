import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BlockRenderer } from './BlockRenderer';
import { parseBlocksDoc } from '@/lib/blocks/parse';
import '@/i18n';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
let mockOff: string[] = [];
vi.mock('@/hooks/useModules', () => ({
  useModules: () => ({ isEnabled: (id: string) => !mockOff.includes(id), paymentsAllowed: true }),
}));
vi.mock('@/hooks/useDesignTokens', async () => {
  const { DEFAULT_TOKENS } = await import('@/lib/designTokens');
  return { useDesignTokens: () => ({ tokens: DEFAULT_TOKENS }) };
});

const renderDoc = (raw: unknown) => {
  const { doc } = parseBlocksDoc(raw);
  return render(<MemoryRouter><BlockRenderer blocks={doc.blocks} /></MemoryRouter>);
};

describe('BlockRenderer', () => {
  beforeEach(() => { mockOff = []; });

  it('draws all six block types and skips unknown ones', () => {
    renderDoc({ v: 1, blocks: [
      { id: 'h', type: 'hero', props: { title: 'Välkommen', ctaLabel: 'Läs mer', ctaHref: '/sv/courses' } },
      { id: 't', type: 'text', props: { html: '<p>Brödtext</p><script>window.x=1</script>' } },
      { id: 'i', type: 'imageText', props: { image: 'https://x.se/a.jpg', alt: 'En katt', heading: 'Bild' } },
      { id: 'c', type: 'cta', props: { heading: 'Kom igång', buttonLabel: 'Klicka', buttonHref: 'javascript:alert(1)' } },
      { id: 'f', type: 'faq', props: { heading: 'Frågor', items: [{ question: 'Varför?', answer: 'Därför.' }] } },
      { id: 'v', type: 'video', props: { url: 'https://youtu.be/dQw4w9WgXcQ', title: 'Film' } },
      { id: 'x', type: 'karusell', props: {} },
    ] });
    expect(screen.getByRole('heading', { level: 1, name: 'Välkommen' })).toBeInTheDocument();
    expect(screen.getByText('Brödtext')).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByRole('img', { name: 'En katt' })).toBeInTheDocument();
    // Invalid link is sanitized to the contact page.
    expect(screen.getByRole('link', { name: 'Klicka' })).toHaveAttribute('href', '/sv/contact');
    expect(screen.getByText('Varför?')).toBeInTheDocument();
    // Click-to-load: nothing is requested from YouTube until the visitor chooses to.
    expect(screen.queryByTitle('Film')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /(Ladda|Load) .*YouTube/ }));
    expect(screen.getByTitle('Film')).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(document.querySelectorAll('[data-block]')).toHaveLength(6);
  });

  it('loads images in the first block at once and the others when needed', () => {
    const img = (n: string) => `<img src="https://x.se/${n}.png" alt="${n}" style="width:100%">`;
    const image = (id: string) => ({ id, type: 'imageText', props: { image: `https://x.se/${id}.jpg`, alt: id } });
    const loading = (name: string) => screen.getByRole('img', { name }).getAttribute('loading');

    const { unmount } = renderDoc({ v: 1, blocks: [
      { id: 't1', type: 'text', props: { html: img('a') + img('b') } },
      { id: 't2', type: 'text', props: { html: img('c') } },
      image('later'),
    ] });
    expect(['a', 'b', 'c', 'later'].map(loading)).toEqual([null, 'lazy', 'lazy', 'lazy']);
    unmount();

    renderDoc({ v: 1, blocks: [image('top')] });
    expect(loading('top')).toBe('eager');
  });

  it('text block shows trusted video embeds but removes other iframes', () => {
    renderDoc({ v: 1, blocks: [
      { id: 't', type: 'text', props: { html: '<p>Film</p><iframe src="https://player.vimeo.com/video/76979871" width="640" height="360"></iframe><iframe src="https://evil.example/x"></iframe><a href="https://x.se" target="_blank">ext</a>' } },
    ] });
    // Click-to-load: a consent-requiring iframe becomes a placeholder, never a live iframe.
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    const gates = document.querySelectorAll('[data-embed-gate]');
    expect(gates).toHaveLength(1);
    expect(gates[0]).toHaveAttribute('data-embed-src', 'https://player.vimeo.com/video/76979871?dnt=1');
    expect(screen.getByRole('link', { name: 'ext' })).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('dark section style gives light text and a hero further down becomes h2', () => {
    renderDoc({ v: 1, blocks: [
      { id: 'c', type: 'cta', props: { heading: 'Mörk' }, variant: { background: 'dark' } },
      { id: 'h', type: 'hero', props: { title: 'Andra' } },
    ] });
    expect(document.querySelector('[data-block="cta"]')).toHaveClass('bg-foreground', 'text-background');
    expect(screen.getByRole('heading', { level: 2, name: 'Andra' })).toBeInTheDocument();
  });

  it('draws features in columns and skips empty features', () => {
    renderDoc({ v: 1, blocks: [
      { id: 'p', type: 'features', props: { heading: 'Därför', items: [
        { icon: 'Leaf', title: 'Lugnt', text: 'I din takt' },
        { icon: 'okänd', title: '', text: '' },
        { icon: 'Sun', title: 'Ljust', text: '' },
      ], columns: '2' } },
    ] });
    expect(screen.getByRole('heading', { level: 2, name: 'Därför' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Lugnt', 'Ljust']);
    expect(document.querySelector('[data-block="features"] .grid')).toHaveClass('md:grid-cols-2');
  });

  it('does not draw dynamic blocks for disabled modules', () => {
    mockOff = ['services'];
    renderDoc({ v: 1, blocks: [
      { id: 's', type: 'services', props: { heading: 'Tjänster' } },
      { id: 't', type: 'text', props: { html: '<p>Kvar</p>' } },
    ] });
    expect(document.querySelector('[data-block="services"]')).toBeNull();
    expect(screen.getByText('Kvar')).toBeInTheDocument();
  });

  it('shows the system page\'s own content where the pageContent block is placed', () => {
    const { doc } = parseBlocksDoc({ v: 1, blocks: [
      { id: 'h', type: 'hero', props: { title: 'Kontakt' } },
      { id: 'c', type: 'pageContent', props: {} },
      { id: 't', type: 'text', props: { html: '<p>Efter</p>' } },
    ] });
    render(<MemoryRouter><BlockRenderer blocks={doc.blocks} nativeContent={<p>Formuläret</p>} /></MemoryRouter>);
    const order = Array.from(document.querySelectorAll('[data-block]')).map((el) => el.getAttribute('data-block'));
    expect(order).toEqual(['hero', 'pageContent', 'text']);
    expect(document.querySelector('[data-block="pageContent"]')).toHaveTextContent('Formuläret');
  });

  it('hero with label, two heading lines and two buttons', () => {
    renderDoc({ v: 1, blocks: [
      { id: 'h', type: 'hero', props: { eyebrow: 'Nytt', title: 'Rad ett', titleLine2: 'Rad två', ctaLabel: 'A', ctaHref: '/a', cta2Label: 'B', cta2Href: '/b', background: 'contours' } },
    ] });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Rad ettRad två');
    expect(screen.getByText('Nytt')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'B' })).toHaveAttribute('href', '/b');
  });
});
