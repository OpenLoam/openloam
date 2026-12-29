import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EMPTY_FILTERS } from '@/lib/emailHistory';

type Result = { data: unknown[] | null; error: { code?: string; message?: string } | null; count: number | null };

const selects: string[] = [];
const calls: [string, ...unknown[]][] = [];
let results: Result[] = [];

function builder() {
  const b: Record<string, unknown> = {};
  for (const m of ['eq', 'ilike', 'gte', 'lt', 'order']) {
    b[m] = (...args: unknown[]) => { calls.push([m, ...args]); return b; };
  }
  b.range = (...args: unknown[]) => { calls.push(['range', ...args]); return Promise.resolve(results.shift()); };
  return b;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ select: (cols: string) => { selects.push(cols); return builder(); } }) },
}));

describe('fetchSentEmailsPage', () => {
  beforeEach(() => {
    vi.resetModules();
    selects.length = 0;
    calls.length = 0;
    results = [];
  });

  it('selects list columns without html and filters in the database', async () => {
    results = [{ data: [{ id: '1' }], error: null, count: 41 }];
    const { fetchSentEmailsPage } = await import('./sentEmails');
    const page = await fetchSentEmailsPage({ ...EMPTY_FILTERS, type: 'nyheter', source: 'campaign', search: '50%' }, 2);
    expect(selects[0]).toContain('source');
    expect(selects[0]).not.toMatch(/\bhtml\b/);
    expect(calls).toContainEqual(['eq', 'email_type', 'nyheter']);
    expect(calls).toContainEqual(['eq', 'source', 'campaign']);
    expect(calls).toContainEqual(['ilike', 'subject', '%50\\%%']);
    expect(calls).toContainEqual(['range', 40, 59]);
    expect(page).toMatchObject({ total: 41, sourceSupported: true });
  });

  it('falls back to a query without source when the column is missing', async () => {
    results = [
      { data: null, error: { code: '42703', message: 'column sent_emails.source does not exist' }, count: null },
      { data: [{ id: '1' }], error: null, count: 1 },
    ];
    const { fetchSentEmailsPage } = await import('./sentEmails');
    const page = await fetchSentEmailsPage({ ...EMPTY_FILTERS, source: 'campaign', type: 'nyheter' }, 0);
    expect(selects).toHaveLength(2);
    expect(selects[1]).not.toContain('source');
    expect(page.sourceSupported).toBe(false);
    expect(page.rows).toHaveLength(1);
    // the source filter is dropped on the retry
    expect(calls.filter((c) => c[0] === 'eq' && c[1] === 'source')).toHaveLength(1);
  });

  it('throws other errors', async () => {
    results = [{ data: null, error: { code: '42501', message: 'denied' }, count: null }];
    const { fetchSentEmailsPage } = await import('./sentEmails');
    await expect(fetchSentEmailsPage(EMPTY_FILTERS, 0)).rejects.toMatchObject({ code: '42501' });
  });

  it('remembers the missing column for 10 minutes, then tries source again', async () => {
    vi.useFakeTimers();
    try {
      const missing = { data: null, error: { code: '42703', message: 'x' }, count: null };
      const ok = { data: [], error: null, count: 0 };
      results = [missing, ok, ok];
      const { fetchSentEmailsPage } = await import('./sentEmails');
      await fetchSentEmailsPage(EMPTY_FILTERS, 0); // fails, retries without source
      await fetchSentEmailsPage(EMPTY_FILTERS, 0); // goes straight to the fallback
      expect(selects.filter((c) => c.includes('source'))).toHaveLength(1);
      results = [ok];
      vi.advanceTimersByTime(11 * 60 * 1000);
      const page = await fetchSentEmailsPage(EMPTY_FILTERS, 0);
      expect(selects.filter((c) => c.includes('source'))).toHaveLength(2);
      expect(page.sourceSupported).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
