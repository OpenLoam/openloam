import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from '@/i18n';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) }));
const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], calls: [] as unknown[][], off: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => {
  // Applies the equality filters, like the database for an admin: every row is readable.
  const query = (table: string) => {
    let rows = table === 'reviews' ? state.rows : [];
    const q = {
      select: (columns: string) => { state.calls.push(['select', table, columns]); return q; },
      eq: (column: string, value: unknown) => { state.calls.push(['eq', column, value]); rows = rows.filter((r) => r[column] === value); return q; },
      not: (column: string) => { rows = rows.filter((r) => r[column] != null); return q; },
      order: () => q,
      limit: (n: number) => { rows = rows.slice(0, n); return q; },
      then: (done: (r: object) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
    };
    return q;
  };
  return { supabase: { from: query } };
});
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: (m: string) => !state.off.includes(m), isPathEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', setLanguage: async () => {} }) }));

import { BlockRenderer } from './BlockRenderer';
import { collectIssues, parseBlocksDoc, sanitizeBlocksDoc } from '@/lib/blocks/parse';
import { duplicateBlocks } from '@/lib/blocks/duplicate';
import { bannerLayers } from '@/lib/blocks/banner';
import { shortenQuote, stripQuoteMarks } from '@/lib/blocks/reviewQuotes';

const doc = (type: string, props: object) => parseBlocksDoc({ v: 2, blocks: [{ id: 'a', type, props }] });
const show = (type: string, props: object, preview = false) => {
  const { doc: d, warnings } = doc(type, props);
  expect(warnings).toEqual([]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><BlockRenderer blocks={d.blocks} preview={preview} /></MemoryRouter></QueryClientProvider>);
};
const codes = (type: string, props: object) => collectIssues(doc(type, props).doc).map((i) => `${i.severity}:${i.code}`);

beforeEach(async () => { Object.assign(state, { rows: [], calls: [], off: [] }); await i18n.changeLanguage('en'); });

describe('image banner', () => {
  const full = { image: 'https://x.se/a.jpg', alt: 'Sea', heading: 'H', text: 'T', buttonLabel: 'Go', buttonHref: '/sv/courses' };

  it.each(['center', 'left', 'box'])('%s: picture with alt text, heading, text and link', (layout) => {
    const { container } = show('imageBanner', { ...full, layout });
    expect(screen.getByRole('img', { name: 'Sea' })).toHaveAttribute('src', full.image);
    expect(screen.getByRole('heading', { level: 2, name: 'H' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go' })).toHaveAttribute('href', '/sv/courses');
    // The dark layers are decorative; the box variant has none.
    expect(container.querySelectorAll('section > div[aria-hidden]')).toHaveLength(layout === 'box' ? 0 : layout === 'left' ? 2 : 1);
  });

  it('the alt text blocks publishing; other gaps only warn', () => {
    expect(codes('imageBanner', full)).toEqual([]);
    expect(codes('imageBanner', { ...full, alt: ' ' })).toEqual(['error:imageAltMissing']);
    expect(codes('imageBanner', { buttonLabel: 'Go' })).toEqual(['warning:imageMissing', 'warning:ctaHrefMissing']);
  });

  it('an untouched block draws nothing, and an unsafe link goes to the contact page', () => {
    const { container } = show('imageBanner', {});
    expect(container.querySelector('section')).toBeNull();
    expect(parseBlocksDoc({ v: 2, blocks: [{ type: 'imageBanner', props: { buttonHref: 'javascript:alert(1)' } }] }).doc.blocks[0].props.buttonHref).toBe('');
  });
});

describe('gallery', () => {
  const images = ['a', 'b', 'c'].map((n) => ({ image: `https://x.se/${n}.jpg`, alt: `Alt ${n}` }));
  const thumb = (n: string) => screen.getByRole('button', { name: new RegExp(`^Alt ${n}\\s*Enlarge the image$`) });

  it.each(['grid', 'mosaic', 'row'])('%s: every image is a button with its alt text, loaded lazily', (layout) => {
    const { container } = show('gallery', { images, layout });
    expect(screen.getAllByRole('button')).toHaveLength(3);
    for (const img of container.querySelectorAll('img')) expect(img).toHaveAttribute('loading', 'lazy');
  });

  it('the row can be focused and scrolled with the keyboard', () => {
    show('gallery', { images, layout: 'row' });
    expect(screen.getByRole('group', { name: 'Images, scroll sideways' })).toHaveAttribute('tabindex', '0');
  });

  it('enlarged: arrow keys go round, Esc closes, and the focus returns to the clicked image', async () => {
    show('gallery', { images });
    thumb('b').focus();
    fireEvent.click(thumb('b'));
    const dialog = screen.getByRole('dialog', { name: 'Enlarged image' });
    const shown = () => within(dialog).getByRole('img').getAttribute('alt');
    expect(shown()).toBe('Alt b');
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(shown()).toBe('Alt c');
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(shown()).toBe('Alt a');
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(shown()).toBe('Alt c');
    expect(within(dialog).getByText('Image 3 of 3: Alt c')).toHaveAttribute('aria-live', 'polite');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }));
    expect(shown()).toBe('Alt a');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(thumb('b')).toHaveFocus());
  });

  it('a single image has no next and previous', () => {
    show('gallery', { images: images.slice(0, 1) });
    fireEvent.click(thumb('a'));
    expect(within(screen.getByRole('dialog')).getAllByRole('button')).toHaveLength(1);
  });

  describe('links and text on the images', () => {
    const [a, b, c] = images;

    it.each(['grid', 'mosaic', 'row'])('%s: a linked image is a link named by its text, otherwise by its alt text', (layout) => {
      show('gallery', { layout, images: [{ ...a, href: '/en/courses', overlayText: 'Our courses' }, { ...b, href: 'https://y.se/x' }, { ...c, overlayText: 'A text' }] });
      const internal = screen.getByRole('link', { name: 'Our courses' });
      expect(internal).toHaveAttribute('href', '/en/courses');
      expect(internal).not.toHaveAttribute('target');
      const external = screen.getByRole('link', { name: 'Alt b' });
      expect(external).toHaveAttribute('href', 'https://y.se/x');
      expect(external).toHaveAttribute('target', '_blank');
      expect(external).toHaveAttribute('rel', 'noopener noreferrer');
      expect(screen.getAllByRole('button', { name: /Enlarge/ })).toHaveLength(1);
      fireEvent.click(internal);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('the text lies on the layer whose contrast banner.test.ts checks, and does not fade on hover', () => {
      const { container } = show('gallery', { images: [{ ...a, overlayText: 'A text' }] });
      const text = screen.getByText('A text');
      // As a string: jsdom drops the colour syntax.
      const { doc: d } = doc('gallery', { images: [{ ...a, overlayText: 'A text' }] });
      const html = renderToStaticMarkup(<MemoryRouter><BlockRenderer blocks={d.blocks} /></MemoryRouter>);
      expect(html).toContain(`style="background:${bannerLayers(DEFAULT_TOKENS.colors.primary).even}">A text`);
      expect(text).toHaveClass('text-white');
      expect(container.querySelector('button')!.className).not.toMatch(/opacity/);
      expect(container.querySelector('button')!.className).toContain('focus-visible:after:shadow');
    });

    it('the enlarged view shows the text and goes only between the images without a link', () => {
      show('gallery', { images: [a, { ...b, href: '/en/courses' }, { ...c, overlayText: 'A text' }] });
      fireEvent.click(screen.getByRole('button', { name: /Alt c/ }));
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('A text')).toHaveAttribute('aria-hidden', 'true');
      expect(within(dialog).getByText('Image 2 of 2: Alt c. A text')).toHaveAttribute('aria-live', 'polite');
      for (const alt of ['Alt a', 'Alt c', 'Alt a']) {
        fireEvent.keyDown(dialog, { key: 'ArrowRight' });
        expect(within(dialog).getByRole('img')).toHaveAttribute('alt', alt);
      }
    });

    it('the only image that can be enlarged has no next and previous, and its text is readable', () => {
      show('gallery', { images: [{ ...a, overlayText: 'A text' }, { ...b, href: '/en/courses' }] });
      fireEvent.click(screen.getByRole('button'));
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getAllByRole('button')).toHaveLength(1);
      expect(within(dialog).getByText('A text')).not.toHaveAttribute('aria-hidden');
    });

    it('a text that repeats the alt text is read once', () => {
      show('gallery', { images: [{ ...a, overlayText: 'alt A ' }, b] });
      const image = screen.getByRole('button', { name: /^alt A\s*Enlarge the image$/ });
      fireEvent.click(image);
      expect(within(screen.getByRole('dialog')).getByText('Image 1 of 2: alt A')).toBeInTheDocument();
    });

    it.each(['javascript:alert(1)', '//evil.test', 'http://a.se', '/\\evil.test'])('%s is never a link, and blocks publishing', (href) => {
      const props = { images: [{ ...a, href }] };
      show('gallery', props);
      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.getByRole('button', { name: /Enlarge/ })).toBeInTheDocument();
      expect(codes('gallery', props)).toEqual(['error:imageHrefInvalid']);
    });

    it('checks: allowed links pass, a text that is too long blocks publishing', () => {
      expect(codes('gallery', { images: [{ ...a, href: '/en/courses', overlayText: 'x'.repeat(60) }, { ...b, href: ' https://y.se ' }] })).toEqual([]);
      expect(codes('gallery', { images: [{ ...a, overlayText: 'x'.repeat(61) }] })).toEqual(['error:itemTooLong']);
    });

    it('no links in the editor preview, but the text is shown', () => {
      show('gallery', { images: [{ ...a, href: '/en/courses', overlayText: 'A text' }] }, true);
      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.getByText('A text')).toBeInTheDocument();
    });
  });

  describe('the scrolling row', () => {
    const size = { client: 100, scroll: 100 };
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => size.client);
      vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => size.scroll);
      return () => { vi.restoreAllMocks(); };
    });
    const ui = (n: number) => (
      <MemoryRouter><BlockRenderer preview blocks={doc('gallery', { images: images.slice(0, n), layout: 'row' }).doc.blocks} /></MemoryRouter>
    );

    it('measures again when images are added or removed', () => {
      size.scroll = 100;
      const { rerender } = render(ui(1));
      expect(screen.queryByRole('button')).toBeNull();
      size.scroll = 300;
      rerender(ui(3));
      expect(screen.getAllByRole('button')).toHaveLength(2);
      size.scroll = 100;
      rerender(ui(1));
      expect(screen.queryByRole('button')).toBeNull();
    });

    it('a button at the end of the row keeps the focus and does nothing', () => {
      size.scroll = 300;
      render(ui(3));
      const row = screen.getByRole('group');
      const scrollBy = vi.fn();
      row.scrollBy = scrollBy;
      const on = screen.getByRole('button', { name: 'Show more images' });
      on.focus();
      fireEvent.click(on);
      expect(scrollBy).toHaveBeenCalledTimes(1);
      row.scrollLeft = 200;
      fireEvent.scroll(row);
      expect(on).toHaveAttribute('aria-disabled', 'true');
      expect(on).toHaveFocus();
      expect(on).not.toBeDisabled();
      fireEvent.click(on);
      expect(scrollBy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Show earlier images' })).toHaveAttribute('aria-disabled', 'false');
    });
  });

  it('cannot be enlarged in the editor preview, where an empty gallery explains itself', () => {
    show('gallery', { images }, true);
    expect(screen.queryByRole('button')).toBeNull();
    show('gallery', {}, true);
    expect(screen.getByText(/Nothing to show right now/)).toBeInTheDocument();
  });

  it('empty ⇒ the section is hidden', () => {
    const { container } = show('gallery', { heading: 'Pictures', images: [{ image: '', alt: '' }] });
    expect(container.querySelector('section > div')).toBeEmptyDOMElement();
  });

  it('a bad address costs only that image, and it and missing alt texts block publishing', () => {
    const bad = { images: [...images, { image: 'javascript:alert(1)', alt: 'x' }] };
    show('gallery', bad);
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(codes('gallery', bad)).toEqual(['error:imageUrlInvalid']);
    expect(codes('gallery', { images: [images[0], { ...images[1], alt: '' }] })).toEqual(['error:imageAltMissing']);
    expect(codes('gallery', { images })).toEqual([]);
    expect(codes('gallery', {})).toEqual(['warning:galleryEmpty']);
  });
});

describe('quotes', () => {
  const items = [
    { text: '”First”', name: 'Ann', role: 'Teacher', image: 'https://x.se/ann.jpg', alt: 'Ann' },
    { text: ' ', name: 'Empty' },
    { text: 'Second', name: 'Bo' },
  ];

  it('one large quote, with one pair of quotation marks', () => {
    const { container } = show('quotes', { items });
    expect(container.querySelectorAll('blockquote')).toHaveLength(1);
    expect(container.querySelector('blockquote')).toHaveTextContent('“First”');
    expect(container.querySelector('figcaption')).toHaveTextContent('AnnTeacher');
    expect(container.querySelector('img')).toBeNull();
  });

  it('with photo, and without one it is a large quote', () => {
    show('quotes', { items, layout: 'photo' });
    expect(screen.getByRole('img', { name: 'Ann' })).toBeInTheDocument();
    const { container } = show('quotes', { items: [items[2]], layout: 'photo' });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('blockquote')).toHaveTextContent('Second');
  });

  it('cards show all quotes with a text', () => {
    const { container } = show('quotes', { items, layout: 'cards' });
    expect(container.querySelectorAll('blockquote')).toHaveLength(2);
  });

  it('nothing to show ⇒ the section is hidden, also with a heading', () => {
    const { container } = show('quotes', { heading: 'Voices', items: [items[1]] });
    expect(container.querySelector('section > div')).toBeEmptyDOMElement();
  });

  it('checks what is shown', () => {
    expect(codes('quotes', {})).toEqual(['warning:quotesEmpty']);
    expect(codes('quotes', { items })).toEqual(['warning:quotesOnlyFirst']);
    expect(codes('quotes', { items, layout: 'cards' })).toEqual([]);
    expect(codes('quotes', { items: [{ ...items[0], alt: '' }], layout: 'photo' })).toEqual(['error:imageAltMissing']);
    expect(codes('quotes', { items: [{ ...items[0], alt: '' }], layout: 'cards' })).toEqual([]);
    expect(codes('quotes', { items: [items[2]], layout: 'photo' })).toEqual(['warning:quotePhotoMissing']);
    expect(codes('quotes', { source: 'reviews', layout: 'photo' })).toEqual(['warning:quotesReviewPhoto']);
  });

  describe('from reviews', () => {
    const review = (over: object) => ({
      status: 'approved', review_text: 'Good', display_name: 'A', display_title: null, source: 'platform',
      course_id: 'c', service_id: null, courses: { is_published: true }, services: null, ...over,
    });

    it('shows only approved reviews of something published, also to an admin who can read them all', async () => {
      state.rows = [
        review({ review_text: 'Visible', source: 'linkedin' }), review({ review_text: 'Waiting', status: 'pending' }),
        review({ review_text: 'Unpublished course', courses: { is_published: false } }),
        review({ review_text: 'A service', courses: null, services: { is_published: true } }),
      ];
      const { container } = show('quotes', { source: 'reviews', layout: 'cards' });
      await screen.findByText(/Visible/);
      expect([...container.querySelectorAll('blockquote')].map((q) => q.textContent)).toEqual(['“Visible”', '“A service”']);
      expect(screen.getByText('Published with permission')).toBeInTheDocument();
      expect(state.calls).toContainEqual(['eq', 'status', 'approved']);
      // Only what the public pages already show; never who wrote it.
      const columns = state.calls.find((c) => c[0] === 'select')![2] as string;
      expect(columns).not.toMatch(/user_id|profiles|email|\*/);
    });

    it('leaves out products whose module is off, before the newest are picked', async () => {
      const service = { course_id: null, service_id: 's', courses: null, services: { is_published: true } };
      state.rows = [...Array.from({ length: 60 }, (_, i) => review({ review_text: `Service ${i}`, ...service })), review({ review_text: 'Course' })];
      state.off = ['services'];
      const { container, unmount } = show('quotes', { source: 'reviews', layout: 'cards' });
      await screen.findByText(/Course/);
      expect(container.querySelectorAll('blockquote')).toHaveLength(1);
      unmount();
      state.off = ['services', 'courses'];
      state.calls = [];
      const off = show('quotes', { source: 'reviews' });
      await waitFor(() => expect(off.container.querySelector('section > div')).toBeEmptyDOMElement());
      expect(state.calls).toEqual([]);
    });

    it('never a photo, and only one quote outside the cards', async () => {
      state.rows = [review({ review_text: 'One' }), review({ review_text: 'Two' })];
      const { container } = show('quotes', { source: 'reviews', layout: 'photo', items });
      await screen.findByText(/One/);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelectorAll('blockquote')).toHaveLength(1);
    });

    it('none, or the module is off ⇒ the section is hidden and nothing is fetched', async () => {
      const { container } = show('quotes', { source: 'reviews', heading: 'Voices' });
      await waitFor(() => expect(container.querySelector('section > div')).toBeEmptyDOMElement());
      state.rows = [review({})];
      state.off = ['reviews'];
      state.calls = [];
      const off = show('quotes', { source: 'reviews' });
      expect(off.container.querySelector('section > div')).toBeEmptyDOMElement();
      expect(state.calls).toEqual([]);
    });
  });

  it('long reviews are cut at a word, and quotation marks are not doubled', () => {
    expect(shortenQuote('kort')).toBe('kort');
    const cut = shortenQuote('ord '.repeat(200));
    expect(cut.length).toBeLessThanOrEqual(281);
    expect(cut).toMatch(/ord…$/);
    for (const [text, out] of [
      ['"Hi"', 'Hi'], [' “Hi” ', 'Hi'], ['”Hej”', 'Hej'], ['„Hallo“', 'Hallo'], ['»Hej«', 'Hej'], ['“He said “no””', 'He said “no”'],
      ['She called it "the best course"', 'She called it "the best course"'], ['"Good" is too weak', '"Good" is too weak'],
      ['"Good" and "useful"', '"Good" and "useful"'], ['“Good” and “useful”', '“Good” and “useful”'], ['"', '"'],
    ]) expect(stripQuoteMarks(text), text).toBe(out);
  });
});

describe('a list with bad items is read item by item', () => {
  const none = { overlayText: '', href: '' };
  const good = { image: 'https://x.se/a.jpg', alt: 'a', ...none };
  const read = (type: string, props: object) => {
    const { doc: d, warnings } = doc(type, props);
    return { props: d.blocks[0].props, warnings: warnings.map((w) => `${w.code}:${w.detail}`) };
  };

  it('null items and null fields cost nothing else, and the admin is told', () => {
    expect(read('gallery', { images: [good, null, 'x', { image: null, alt: 'b' }, { image: good.image, alt: 3 }] })).toEqual({
      props: { heading: '', layout: 'grid', images: [good, { image: '', alt: 'b', ...none }, { image: good.image, alt: '', ...none }] },
      warnings: ['invalidItem:images'],
    });
    const quotes = read('quotes', { items: [{ text: 'A' }, null, { text: 'B', image: null }] });
    expect((quotes.props.items as { text: string }[]).map((i) => i.text)).toEqual(['A', 'B']);
    expect(quotes.warnings).toEqual(['invalidItem:items']);
  });

  it('an address that is too long is kept, and blocks publishing', () => {
    const long = `data:image/png;base64,${'A'.repeat(5000)}`;
    const { props, warnings } = read('gallery', { images: [good, { image: long, alt: 'b' }] });
    expect(props.images).toEqual([good, { image: long, alt: 'b', ...none }]);
    expect(warnings).toEqual([]);
    expect(codes('gallery', props)).toEqual(['error:itemTooLong', 'error:imageUrlInvalid']);
    expect(codes('quotes', { items: [{ text: 'x'.repeat(1001) }] })).toEqual(['error:itemTooLong']);
  });

  it('more items than the maximum are all kept, and block publishing', () => {
    const images = Array.from({ length: 13 }, () => good);
    const { props, warnings } = read('gallery', { images });
    expect(props.images).toHaveLength(13);
    expect(warnings).toEqual([]);
    expect(codes('gallery', props)).toEqual(['error:tooManyItems']);
    expect(codes('quotes', { items: images.map(() => ({ text: 'x' })), layout: 'cards' })).toEqual(['error:tooManyItems']);
  });

  it('the same goes for points and questions', () => {
    expect(read('faq', { items: [{ question: 'Q', answer: 'A' }, null] }).props.items).toEqual([{ question: 'Q', answer: 'A' }]);
    expect(read('features', { items: [{ title: 'T' }, { title: null, text: 'x' }] }).props.items)
      .toEqual([{ icon: 'CheckCircle', title: 'T', text: '' }, { icon: 'CheckCircle', title: '', text: 'x' }]);
  });
});

describe('the new blocks in the shared page functions', () => {
  const blocks = [
    { id: 'a', type: 'imageBanner', props: { image: 'https://x.se/a.jpg', alt: 'a', layout: 'box', height: 'large' } },
    { id: 'b', type: 'gallery', props: { images: [{ image: 'https://x.se/a.jpg', alt: 'a' }], layout: 'mosaic' }, variant: { edge: 'wave' } },
    { id: 'c', type: 'quotes', props: { items: [{ text: 'T <b>', name: 'N', role: '', image: '', alt: '' }], layout: 'cards' } },
  ];
  it('survive saving, reading and duplicating', () => {
    const read = parseBlocksDoc({ v: 2, blocks });
    expect(read.warnings).toEqual([]);
    const saved = JSON.parse(JSON.stringify(sanitizeBlocksDoc(read.doc)));
    expect(parseBlocksDoc(saved).doc).toEqual(read.doc);
    const copy = duplicateBlocks(saved);
    expect(copy.blocks.map(({ id: _id, ...b }) => b)).toEqual(read.doc.blocks.map(({ id: _id, ...b }) => b));
    expect(copy.blocks.map((b) => b.id)).not.toContain('a');
  });
  it('are allowed on campaign pages and system pages without warnings', () => {
    const { doc: d } = parseBlocksDoc({ v: 2, blocks });
    expect(collectIssues(d, undefined, { campaign: true })).toEqual([]);
    expect(collectIssues(d).map((i) => i.code)).toEqual([]);
  });
});
