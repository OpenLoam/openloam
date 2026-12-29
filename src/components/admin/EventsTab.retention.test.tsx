import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { stockholmDate } from '@/lib/eventOccurrences';

vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled: ['en'], isLoaded: true, isSettled: true }) }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));

let tables: Record<string, unknown[]> = {};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: async () => ({ data: [], error: null }), // the meeting links
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order', 'in']) chain[m] = () => chain;
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: tables[table] ?? [], error: null }).then(ok);
      return chain;
    },
  },
}));

import { EventsTab } from './EventsTab';

const DAY = 86_400_000;
const event = (id: string, daysAgo: number, max: number | null) => ({
  id, title: id, event_type: 'single', recurrence_rule: null, recurrence_day: null, duration_minutes: 60,
  start_time: new Date(Date.now() - daysAgo * DAY).toISOString(), end_time: null,
  location_type: 'online', location_name: null, max_participants: max, is_published: true,
});
const signup = (e: ReturnType<typeof event>) => ({ event_id: e.id, event_date: stockholmDate(new Date(e.start_time)) });

beforeEach(async () => { await i18n.changeLanguage('en'); });

it('shows no sign-up count for events past the retention period, also when a purchase is left', async () => {
  const recent = event('Recent', 300, 20);
  const oldLimited = event('Old limited', 400, 21);
  const oldEmpty = event('Old empty', 400, 22);
  const oldOpen = event('Old open', 400, null);
  tables = {
    events: [recent, oldLimited, oldEmpty, oldOpen],
    event_signups: [signup(recent), signup(oldLimited), signup(oldOpen)],
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><EventsTab /></MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByText('1/20')).toBeInTheDocument());
  expect(screen.getByText('Old limited')).toBeInTheDocument();
  expect(screen.queryByText(/^\d+\/2[12]$/)).toBeNull();
  expect(screen.getAllByTitle(/Confirmed sign-ups for the session/)).toHaveLength(1);
});
