import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useEffect, type ReactNode } from 'react';
import i18n from '@/i18n';

// jsdom has no ResizeObserver, which the radio buttons use.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

/** An instructor's Fees tab while the module or team mode is off. */

type Row = Record<string, unknown> & { instructor_id: string; status: string };
const db = vi.hoisted(() => ({
  settings: {} as Record<string, string>,
  rows: { instructor_fees: [], instructor_statements: [] } as Record<string, unknown[]>,
  failSettings: false,
  failCounts: false,
  /** Count queries sent, i.e. the check for unsettled fees. */
  counts: [] as string[],
}));
const auth = vi.hoisted(() => ({ user: { id: 'me' }, isAdmin: false, isInstructor: true }));
const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke },
    from: (table: string) => {
      if (table === 'admin_settings') {
        return { select: () => ({ eq: (_c: string, key: string) => ({
          maybeSingle: async () => (db.failSettings
            ? { data: null, error: new Error('read failed') }
            : { data: key in db.settings ? { value: db.settings[key] } : null, error: null }),
        }) }) };
      }
      if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
      return {
        select: (_cols: string, options?: { head?: boolean }) => {
          let rows = db.rows[table] as Row[];
          const query = {
            in: (col: string, values: string[]) => { rows = rows.filter((r) => values.includes(r[col] as string)); return query; },
            eq: (col: string, value: string) => { rows = rows.filter((r) => r[col] === value); return query; },
            or: () => query,
            order: () => query,
            then: async (resolve: (answer: unknown) => void) => {
              // Long enough for the pending state of a refetch to be rendered.
              await new Promise((r) => setTimeout(r, 5));
              if (!options?.head) return resolve({ data: rows, error: null });
              db.counts.push(table);
              return resolve(db.failCounts ? { count: null, error: new Error('count failed') } : { count: rows.length, error: null });
            },
          };
          return query;
        },
      };
    },
  },
}));

import { useFeesTabVisible } from '@/hooks/useFeesTabVisible';
import { InstructorFeesTab } from './InstructorFeesTab';

const configure = ({ charging, teamMode }: { charging: boolean; teamMode: boolean }) => {
  db.settings = {
    instructor_billing: JSON.stringify({ v: 1, enabled: charging, feeCents: 15000, currency: 'SEK', creditDays: 14, pricesIncludeTax: false }),
    team_mode: JSON.stringify({ v: 1, enabled: teamMode }),
  };
};
const fee = (over: Partial<Row> = {}): Row => ({
  id: 'f1', course_id: 'c1', instructor_id: 'me', amount_cents: 15000, currency: 'SEK', status: 'pending', created_at: '2026-01-01T00:00:00Z', ...over,
});
const statement = (status: string, instructor_id = 'me'): Row => ({ id: 's1', status, instructor_id });

const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>
  );
};
const tab = (search = '') => renderHook(() => useFeesTabVisible(new URLSearchParams(search)), { wrapper: wrapper() }).result;
/** Lets the settings and, if there is one, the check for unsettled fees finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(async () => {
  await i18n.changeLanguage('en');
  invoke.mockReset();
  Object.assign(auth, { user: { id: 'me' }, isAdmin: false, isInstructor: true });
  Object.assign(db, { rows: { instructor_fees: [], instructor_statements: [] }, failSettings: false, failCounts: false, counts: [] });
  configure({ charging: false, teamMode: true });
});

describe('useFeesTabVisible for an instructor', () => {
  it('shows without an extra query while the module and team mode are on', async () => {
    configure({ charging: true, teamMode: true });
    const visible = tab();
    await waitFor(() => expect(visible.current).toBe(true));
    await settle();
    expect(db.counts).toEqual([]);
  });

  it.each([
    ['the module is off', { charging: false, teamMode: true }],
    ['team mode is off', { charging: true, teamMode: false }],
    ['both are off', { charging: false, teamMode: false }],
  ])('stays with own unsettled fees when %s', async (_label, settings) => {
    configure(settings);
    db.rows.instructor_fees = [fee()];
    const visible = tab();
    await waitFor(() => expect(visible.current).toBe(true));
  });

  it.each(['open', 'invoiced'])('stays with an own statement that is %s', async (status) => {
    db.rows.instructor_statements = [statement(status)];
    const visible = tab();
    await waitFor(() => expect(visible.current).toBe(true));
  });

  it('is hidden when everything is settled, whatever others owe', async () => {
    db.rows.instructor_fees = [fee({ status: 'paid' }), fee({ status: 'credited' }), fee({ instructor_id: 'other' })];
    db.rows.instructor_statements = [statement('paid'), statement('cancelled'), statement('invoiced', 'other')];
    const visible = tab();
    await waitFor(() => expect(db.counts).toHaveLength(2));
    await settle();
    expect(visible.current).toBe(false);
  });

  it('shows when the check fails', async () => {
    db.failCounts = true;
    const visible = tab();
    await waitFor(() => expect(visible.current).toBe(true));
  });

  it('checks the fees when the settings cannot be read', async () => {
    db.failSettings = true;
    db.rows.instructor_fees = [fee()];
    const visible = tab();
    await waitFor(() => expect(visible.current).toBe(true));
  });

  it('shows after the return from Stripe even if the payment settled everything', async () => {
    const visible = tab('tab=avgifter&fees=paid');
    await waitFor(() => expect(db.counts).toHaveLength(2));
    await settle();
    expect(visible.current).toBe(true);
  });

  it('checks everyone\'s fees for an admin, and nothing for other users', async () => {
    db.rows.instructor_fees = [fee({ instructor_id: 'other' })];
    Object.assign(auth, { isAdmin: true, isInstructor: false });
    const admin = tab();
    await waitFor(() => expect(admin.current).toBe(true));
    db.counts = [];
    Object.assign(auth, { isAdmin: false, isInstructor: false });
    const other = tab();
    await settle();
    expect(other.current).toBe(false);
    expect(db.counts).toEqual([]);
  });
});

describe('the open Fees tab during a refetch after a failure', () => {
  /** The tab as in Admin.tsx: unmounted, with its dialog, when the hook says that it is hidden. */
  function Host({ log }: { log: boolean[] }) {
    const visible = useFeesTabVisible(new URLSearchParams());
    const queryClient = useQueryClient();
    useEffect(() => { log.push(visible); }, [visible, log]);
    return (
      <>
        <button onClick={() => void queryClient.invalidateQueries()}>Refetch</button>
        {visible && (auth.isAdmin ? <p>Admin tab</p> : <InstructorFeesTab courses={[]} isAdmin={false} onGoToModules={() => {}} />)}
      </>
    );
  }
  const refetch = async () => {
    fireEvent.click(screen.getByText('Refetch'));
    await settle();
  };

  it.each([
    ['the settings', { failSettings: true }],
    ['the unsettled fees', { failCounts: true }],
    ['both', { failSettings: true, failCounts: true }],
  ])('keeps the tab and its dialog when %s could not be read', async (_label, failing) => {
    Object.assign(db, failing);
    db.rows.instructor_fees = [fee()];
    const log: boolean[] = [];
    render(<Host log={log} />, { wrapper: wrapper() });
    fireEvent.click(await screen.findByRole('button', { name: 'Create statement' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await refetch();
    await refetch();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(log).toEqual([false, true]);
  });

  it('keeps the tab for an admin too', async () => {
    Object.assign(auth, { isAdmin: true, isInstructor: false });
    db.failCounts = true;
    const log: boolean[] = [];
    render(<Host log={log} />, { wrapper: wrapper() });
    await screen.findByText('Admin tab');
    await refetch();
    expect(log).toEqual([false, true]);
  });

  it('hides the tab when a later check succeeds and nothing is owed', async () => {
    db.failCounts = true;
    const log: boolean[] = [];
    render(<Host log={log} />, { wrapper: wrapper() });
    await waitFor(() => expect(log).toEqual([false, true]));
    db.failCounts = false;
    await refetch();
    await waitFor(() => expect(log).toEqual([false, true, false]));
  });
});

describe('InstructorFeesTab for an instructor', () => {
  const show = () => render(<InstructorFeesTab courses={[]} isAdmin={false} onGoToModules={() => {}} />, { wrapper: wrapper() });

  it('says that the fee is off and still lets the instructor create a statement', async () => {
    db.rows.instructor_fees = [fee()];
    invoke.mockResolvedValue({ data: { ok: true, url: null }, error: null });
    show();
    expect(await screen.findByText(/The fee is turned off.*Only what you already owe remains/)).toBeInTheDocument();
    expect(screen.queryByText(/You pay .* per participant/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create statement' }));
    expect(await screen.findByRole('radio', { name: /card/i })).toBeChecked();
    expect(screen.getByRole('radio', { name: /invoice/i })).toBeEnabled();
    fireEvent.submit(screen.getByRole('dialog').querySelector('form')!);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('create-instructor-statement', { body: { method: 'card' } }));
  });

  describe('a card payment left halfway', () => {
    const openStatement = (over: Partial<Row> = {}): Row => ({
      ...statement('open'), created_at: '2026-01-02T00:00:00Z', payment_method: 'card', fee_count: 1, currency: 'SEK',
      net_amount_cents: 15000, tax_amount_cents: 0, stripe_account_id: null, ...over,
    });
    const resume = () => screen.findByRole('button', { name: /^Continue to payment/ });
    const cancel = () => screen.findByRole('button', { name: /^Cancel payment/ });
    const assign = vi.fn();
    const realLocation = window.location;
    beforeEach(() => {
      assign.mockReset();
      toast.mockReset();
      toast.success.mockReset();
      db.rows.instructor_statements = [openStatement()];
      Object.defineProperty(window, 'location', { configurable: true, value: { assign } });
    });
    afterEach(() => { Object.defineProperty(window, 'location', { configurable: true, value: realLocation }); });

    it('continues on the address the server gives, once per click', async () => {
      invoke.mockResolvedValue({ data: { ok: true, outcome: 'open', url: 'https://checkout.stripe.com/c/x' }, error: null });
      show();
      const button = await resume();
      fireEvent.click(button);
      fireEvent.click(button);
      expect(await cancel()).toBeDisabled();
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/x'));
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith('create-instructor-statement', { body: { action: 'resume', statementId: 's1' } });
      expect(button).toBeDisabled();
    });

    it('can be used again, with fresh data, after Back from Stripe', async () => {
      invoke.mockResolvedValue({ data: { ok: true, outcome: 'open', url: 'https://checkout.stripe.com/c/x' }, error: null });
      show();
      fireEvent.click(await resume());
      await waitFor(() => expect(assign).toHaveBeenCalled());
      const pageShow = (persisted: boolean) => fireEvent(window, Object.assign(new Event('pageshow'), { persisted }));
      pageShow(false);
      expect(await resume()).toBeDisabled();
      pageShow(true);
      expect(await resume()).toBeEnabled();
      expect(await cancel()).toBeEnabled();
      db.rows.instructor_statements = [openStatement({ status: 'paid', paid_at: '2026-01-03T00:00:00Z' })];
      pageShow(true);
      expect(await screen.findByText(/Paid by card/)).toBeInTheDocument();
    });

    it('warns before paying again when Stripe does not know the payment', async () => {
      invoke.mockResolvedValue({ data: { ok: true, outcome: 'not_found' }, error: null });
      show();
      fireEvent.click(await resume());
      await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/not found at Stripe.*contact the site owner before/), expect.anything()));
      expect(toast).not.toHaveBeenCalled();
    });

    it('never goes to an address that is not https', async () => {
      invoke.mockResolvedValue({ data: { ok: true, outcome: 'open', url: 'http://pay.example' }, error: null });
      show();
      fireEvent.click(await resume());
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(assign).not.toHaveBeenCalled();
    });

    it('cancels, refetches and moves the focus to the heading', async () => {
      invoke.mockImplementation(async () => {
        db.rows.instructor_statements = [];
        db.rows.instructor_fees = [fee()];
        return { data: { ok: true, outcome: 'released' }, error: null };
      });
      show();
      fireEvent.click(await cancel());
      await waitFor(() => expect(screen.queryByText('Card payment not finished')).toBeNull());
      expect(toast).toHaveBeenCalledWith(expect.stringMatching(/payment is cancelled/));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Create statement' })).toBeEnabled());
      expect(screen.getByRole('heading', { name: 'Statements' })).toHaveFocus();
    });

    it('says that it was already paid instead of cancelled', async () => {
      invoke.mockResolvedValue({ data: { ok: true, outcome: 'paid' }, error: null });
      show();
      fireEvent.click(await cancel());
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/gone through/)));
      expect(toast).not.toHaveBeenCalled();
    });

    it.each([
      ['stripe_unavailable', /nothing was changed/],
      ['stripe_key_rejected', /Contact the site owner/],
      ['payment_not_recorded', /Don't pay again/],
      // The function from before the feature.
      ['unsupported_method', /didn't work/],
    ])('shows the error %s and lets the instructor try again', async (code, text) => {
      invoke.mockResolvedValue({ data: null, error: { context: new Response(JSON.stringify({ error: code }), { status: 409 }) } });
      show();
      fireEvent.click(await cancel());
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(await cancel()).toBeEnabled();
    });

    it('offers to continue also when the payment went through a platform, and says when that is not possible', async () => {
      db.rows.instructor_statements = [openStatement({ stripe_account_id: 'acct_1' })];
      invoke.mockResolvedValue({ data: null, error: { context: new Response(JSON.stringify({ error: 'resume_not_supported' }), { status: 409 }) } });
      show();
      fireEvent.click(await screen.findByRole('button', { name: /^Continue to payment/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/can't be continued/);
    });

    it('has no buttons on settled statements', async () => {
      db.rows.instructor_statements = [openStatement({ status: 'paid', paid_at: '2026-01-03T00:00:00Z' })];
      show();
      await screen.findByText(/Paid by card/);
      expect(screen.queryByRole('button', { name: /^Cancel payment/ })).toBeNull();
    });
  });

  it('shows the price and not the note while the fee is charged', async () => {
    configure({ charging: true, teamMode: false });
    db.rows.instructor_fees = [fee()];
    show();
    expect(await screen.findByText(/You pay 150.SEK/)).toBeInTheDocument();
    expect(screen.queryByText(/The fee is turned off/)).toBeNull();
  });
});
