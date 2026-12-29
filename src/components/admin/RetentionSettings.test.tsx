import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const upsert = vi.fn(async (_row: { key: string; value: string }) => ({ error: null }));

vi.mock('@/hooks/useRetention', () => ({
  RETENTION_QUERY_KEY: ['retention'],
  useRetention: () => ({ retention: { v: 1, leadsMonths: 24, logsMonths: 12 }, isLoaded: true }),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ upsert }) },
}));

import { RetentionSettings } from './RetentionSettings';

const wrap = () => render(<QueryClientProvider client={new QueryClient()}><RetentionSettings /></QueryClientProvider>);

describe('RetentionSettings', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    upsert.mockClear();
  });

  it('shows the default times and saves changed values', async () => {
    wrap();
    const leads = screen.getByLabelText('Leads utan aktivitet (månader)') as HTMLInputElement;
    expect(leads.value).toBe('24');
    expect((screen.getByLabelText('Mejl- och påminnelseloggar (månader)') as HTMLInputElement).value).toBe('12');
    fireEvent.change(leads, { target: { value: '18' } });
    fireEvent.click(screen.getByText('Spara'));
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
    const row = upsert.mock.calls[0][0];
    expect(row.key).toBe('retention');
    expect(JSON.parse(row.value)).toEqual({ v: 1, leadsMonths: 18, logsMonths: 12 });
  });

  it('blocks saving of invalid values', () => {
    wrap();
    fireEvent.change(screen.getByLabelText('Leads utan aktivitet (månader)'), { target: { value: '0' } });
    expect(screen.getByRole('alert')).toHaveTextContent('helt antal månader');
    expect((screen.getByText('Spara').closest('button') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Leads utan aktivitet (månader)'), { target: { value: '121' } });
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
