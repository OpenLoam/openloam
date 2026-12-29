import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { DEFAULT_TOKENS, type DesignTokens } from '@/lib/designTokens';

const theme = vi.hoisted(() => ({ tokens: null as unknown }));
vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: theme.tokens as DesignTokens, isLoaded: true }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));

import { BlockForm, SectionStyleControls } from './BlockForm';
import { createBlock } from '@/lib/blocks/parse';

const group = (name: RegExp) => screen.getByRole('radiogroup', { name });
const chosen = (g: HTMLElement) => within(g).getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.textContent);

describe('Standard in the block editor', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    theme.tokens = { ...DEFAULT_TOKENS, sectionDefaults: { background: 'dark' }, blockDefaults: { ctaStyle: 'banner' } };
  });

  it('Standard is first, chosen when nothing is stored, and shows what it is right now', () => {
    render(<SectionStyleControls blockId="a" value={undefined} onChange={vi.fn()} />);
    const bg = group(/^Background/);
    expect(within(bg).getAllByRole('radio')[0]).toHaveTextContent('Standard (Dark)');
    expect(chosen(bg)).toEqual(['Standard (Dark)']);
    expect(screen.queryByText(/own choice/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Reset/ })).toBeNull();
  });

  it('stores only the adjusted property, and Standard removes it again', () => {
    const onChange = vi.fn();
    const { rerender } = render(<SectionStyleControls blockId="a" value={undefined} onChange={onChange} />);
    fireEvent.click(within(group(/^Background/)).getByText('Tinted'));
    expect(onChange).toHaveBeenLastCalledWith({ background: 'muted' });

    rerender(<SectionStyleControls blockId="a" value={{ background: 'muted', align: 'center' }} onChange={onChange} />);
    expect(screen.getAllByText(/own choice/)).toHaveLength(2);
    fireEvent.click(within(group(/^Background/)).getByText('Standard (Dark)'));
    expect(onChange).toHaveBeenLastCalledWith({ align: 'center' });
    fireEvent.click(screen.getByRole('button', { name: /Reset to Standard/ }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('an own choice that equals the central default is still an own choice', () => {
    render(<SectionStyleControls blockId="a" value={{ background: 'dark' }} onChange={vi.fn()} />);
    expect(chosen(group(/^Background/))).toEqual(['Dark']);
    expect(screen.getByText(/own choice/)).toBeInTheDocument();
  });

  it('the design choices in a block start on Standard and show the theme\'s value', () => {
    render(<QueryClientProvider client={new QueryClient()}><BlockForm block={createBlock('cta')} onChange={vi.fn()} /></QueryClientProvider>);
    expect(chosen(group(/^Style/))).toEqual(['Standard (Banner)']);
  });
});
