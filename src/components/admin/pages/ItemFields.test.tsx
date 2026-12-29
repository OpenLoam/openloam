import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as renderPlain, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));

import { BlockForm } from './BlockForm';
import { createBlock } from '@/lib/blocks/parse';

// The link field looks up the site's pages.
const render = (ui: JSX.Element) => renderPlain(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('image and quote lists in the block editor', () => {
  beforeEach(async () => { await i18n.changeLanguage('en'); });

  it('the gallery: add an image and describe it', async () => {
    const onChange = vi.fn();
    render(<BlockForm block={createBlock('gallery')} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add image' }));
    fireEvent.change(screen.getByLabelText('Image'), { target: { value: 'x' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('https://');
    fireEvent.change(screen.getByLabelText('Image'), { target: { value: 'https://x.se/a.jpg' } });
    fireEvent.change(screen.getByLabelText('Alt text'), { target: { value: 'Sea' } });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ images: [{ image: 'https://x.se/a.jpg', alt: 'Sea', overlayText: '', href: '' }] })));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the gallery: a text on the image, and a link that is checked while it is typed', async () => {
    const onChange = vi.fn();
    render(<BlockForm block={createBlock('gallery')} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add image' }));
    fireEvent.change(screen.getByLabelText('Text on the image (optional)'), { target: { value: 'Our courses' } });
    const link = screen.getByLabelText('Link (optional)');
    fireEvent.change(link, { target: { value: 'javascript:alert(1)' } });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.change(link, { target: { value: '/courses' } });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ images: [{ image: '', alt: '', overlayText: 'Our courses', href: '/courses' }] }));
    expect(screen.getByRole('button', { name: /Link \(optional\)/ })).toBeInTheDocument(); // the page picker
  });

  it('quotes: photo and consent hint only in the layout with a photo, number only for cards from reviews', async () => {
    render(<BlockForm block={createBlock('quotes')} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add quote' }));
    expect(screen.queryByText(/has agreed/)).toBeNull();
    expect(screen.queryByLabelText('Photo')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Quote with photo' }));
    expect(await screen.findByText(/has agreed/)).toBeInTheDocument();
    expect(screen.getByLabelText('Photo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Approved reviews' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add quote' })).toBeNull());
    expect(screen.queryByRole('radio', { name: '12' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Cards' }));
    expect(await screen.findByRole('radio', { name: '12' })).toBeInTheDocument();
  });
});
