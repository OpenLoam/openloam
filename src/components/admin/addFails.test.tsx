import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';
import '@/i18n/adminTexts';

const db = vi.hoisted(() => ({ error: null as { message: string } | null, toast: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: db.toast, success: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => {
  const from = () => {
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'is', 'order', 'limit']) chain[m] = () => chain;
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.insert = async () => ({ error: db.error });
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(ok);
    return chain;
  };
  return { supabase: { from, rpc: async () => ({ data: [], error: null }) } };
});

import { BlogTab } from './BlogTab';
import { ServicesTab } from './ServicesTab';

it.each([['tag', <BlogTab key="b" />, 'New tag (Svenska)...'], ['category', <ServicesTab key="s" />, 'New category...']])(
  'a %s that could not be added is reported and what was typed stays', async (_name, tab, placeholder) => {
    db.toast.mockClear();
    db.error = { message: 'refused' };
    render(<QueryClientProvider client={new QueryClient()}>{tab}</QueryClientProvider>);
    const field = await screen.findByPlaceholderText(placeholder);
    fireEvent.change(field, { target: { value: 'Yoga' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(db.toast).toHaveBeenCalledWith(expect.stringContaining('refused')));
    expect(field).toHaveValue('Yoga');
    db.error = null;
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(field).toHaveValue(''));
  },
);
