import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';
import { hasUnsavedForms } from '@/lib/leaveGuard';

const db = vi.hoisted(() => ({
  error: null as { message: string } | null,
  rows: {} as Record<string, string>,
  saved: [] as { key: string; value: string }[][],
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: async () => ({ data: Object.entries(db.rows).map(([key, value]) => ({ key, value })), error: null }),
      upsert: async (rows: { key: string; value: string }[]) => {
        db.saved.push(rows.map(({ key, value }) => ({ key, value })));
        if (!db.error) for (const r of rows) db.rows[r.key] = r.value;
        return { error: db.error };
      },
    }),
  },
}));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('./IntegrationsCard', () => ({ IntegrationsCard: () => <p>integrations card</p> }));
vi.mock('./AiKeysSettings', () => ({ AiKeysSettings: () => <p>ai card</p> }));
import { ConnectionsTab } from './ConnectionsTab';

const show = () => render(<QueryClientProvider client={new QueryClient()}><ConnectionsTab /></QueryClientProvider>);
const server = () => screen.getByLabelText(/Discord Server ID/);
const booking = () => screen.getByLabelText('Booking link');
beforeEach(() => {
  db.error = null; db.saved = [];
  db.rows = { discord_guild_id: '1', discord_bot_name: 'Bot', booking_url: 'https://cal.com/a' };
});

it('shows the four cards with the saved values', async () => {
  show();
  await waitFor(() => expect(server()).toHaveValue('1'));
  expect(booking()).toHaveValue('https://cal.com/a');
  expect(screen.getByText('integrations card')).toBeInTheDocument();
  expect(screen.getByText('ai card')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Check Discord' })).toBeInTheDocument();
  expect(hasUnsavedForms()).toBe(false);
});

it('each card saves only its own changed field, and the other card keeps its unsaved text', async () => {
  show();
  await waitFor(() => expect(server()).toHaveValue('1'));
  fireEvent.change(server(), { target: { value: ' 22 ' } });
  fireEvent.change(booking(), { target: { value: 'https://cal.com/b' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Discord' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save Discord' })).toBeDisabled());
  expect(db.saved).toEqual([[{ key: 'discord_guild_id', value: '22' }]]);
  expect(booking()).toHaveValue('https://cal.com/b');
  expect(hasUnsavedForms()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save booking link' }));
  await waitFor(() => expect(hasUnsavedForms()).toBe(false));
  expect(db.saved[1]).toEqual([{ key: 'booking_url', value: 'https://cal.com/b' }]);
});

it('a failed save keeps the text as unsaved, and a field can be emptied', async () => {
  show();
  await waitFor(() => expect(booking()).toHaveValue('https://cal.com/a'));
  db.error = { message: 'no' };
  fireEvent.change(booking(), { target: { value: '' } });
  const save = screen.getByRole('button', { name: 'Save booking link' });
  fireEvent.click(save);
  await waitFor(() => expect(save).toBeEnabled());
  expect(booking()).toHaveValue('');
  expect(hasUnsavedForms()).toBe(true);
  db.error = null;
  fireEvent.click(save);
  await waitFor(() => expect(hasUnsavedForms()).toBe(false));
  expect(db.rows.booking_url).toBe('');
});
