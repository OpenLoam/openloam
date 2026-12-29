import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const db = vi.hoisted(() => ({
  setting: null as string | null,
  counts: [] as unknown[],
  countError: null as { message: string } | null,
  log: null as unknown,
  rpc: vi.fn(),
  upsert: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const answer = async () => ({ data: table === 'purchase_purge_log' ? db.log : db.setting && { value: db.setting }, error: null });
      const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: answer, upsert: db.upsert };
      return q;
    },
    rpc: db.rpc,
  },
}));

import { PurchaseRetentionSettings } from './PurchaseRetentionSettings';

const row = (kind: string, action: string, row_count: number) => ({ kind, action, row_count, oldest: '2018-03-01', newest: '2018-12-31' });
const show = () => render(
  <QueryClientProvider client={new QueryClient()}><PurchaseRetentionSettings /></QueryClientProvider>,
);
const written = () => db.upsert.mock.calls.map(([r]) => ({ key: r.key, value: JSON.parse(r.value) }));

describe('PurchaseRetentionSettings', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    Object.assign(db, { setting: null, countError: null, log: null, counts: [row('payments', 'delete', 3), row('service_purchases', 'clear', 1), row('enrollment_invoices', 'keep', 2)] });
    db.rpc.mockReset().mockImplementation(async () => ({ data: db.countError ? null : db.counts, error: db.countError }));
    db.upsert.mockReset().mockResolvedValue({ error: null });
  });

  it('is off, shows the count and is switched on only after the question', async () => {
    show();
    expect(await screen.findByText('Off: nothing is deleted.')).toBeInTheDocument();
    expect(await screen.findByText('Payments:', { exact: false, selector: 'li' })).toHaveTextContent('Payments: 3');
    expect(screen.getByText(/2 older records are kept/)).toBeInTheDocument();
    expect(db.rpc).toHaveBeenCalledWith('preview_purchase_purge', { p_years: 7 });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on deletion…' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('4 records will be deleted or cleared');
    expect(db.upsert).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete old records' }));
    expect(await screen.findByText('On: records are deleted after 7 years.')).toBeInTheDocument();
    expect(written()).toEqual([{ key: 'purchase_retention', value: { v: 1, enabled: true, years: 7 } }]);
  });

  it('cannot be switched on without a count', async () => {
    db.countError = { message: 'no such function' };
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be counted');
    expect(screen.getByRole('button', { name: 'Turn on deletion…' })).toBeDisabled();
  });

  it('refuses fewer than 7 years', async () => {
    show();
    await screen.findByText('Off: nothing is deleted.');
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '6' } });
    expect(screen.getByText(/The law requires at least 7/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn on deletion…' })).toBeDisabled();
    expect(db.rpc).not.toHaveBeenCalledWith('preview_purchase_purge', { p_years: 6 });
  });

  it('when on: other years ask again with a new count, and it can be switched off at once', async () => {
    db.setting = '{"v":1,"enabled":true,"years":7}';
    db.log = { ran_at: '2034-01-01T03:30:00Z', result: { payments_deleted: 5, service_purchases_cleared: 1 } };
    show();
    await screen.findByText('On: records are deleted after 7 years.');
    expect(await screen.findByText(/Latest deletion: .*, 6 records\./)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '8' } });
    const change = screen.getByRole('button', { name: 'Change the number of years…' });
    await waitFor(() => expect(change).toBeEnabled());
    expect(db.rpc).toHaveBeenLastCalledWith('preview_purchase_purge', { p_years: 8 });
    fireEvent.click(change);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn off deletion' }));
    expect(await screen.findByText('Off: nothing is deleted.')).toBeInTheDocument();
    expect(written()).toEqual([{ key: 'purchase_retention', value: { v: 1, enabled: false, years: 7 } }]);
  });
});
