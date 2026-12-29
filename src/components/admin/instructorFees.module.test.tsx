import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n from '@/i18n';

/** The `admin_settings` rows, the counts of unsettled rows and which reads fail. */
const db = vi.hoisted(() => ({
  settings: {} as Record<string, string>,
  counts: { instructor_fees: 0, instructor_statements: 0 } as Record<string, number>,
  failSettings: false,
  failWrite: false,
  failCounts: false,
  countFilters: [] as unknown[],
  writes: [] as { key: string; value: string }[],
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => table === 'admin_settings'
      ? {
        select: () => ({
          eq: (_col: string, key: string) => ({
            maybeSingle: async () => (db.failSettings
              ? { data: null, error: new Error('read failed') }
              : { data: key in db.settings ? { value: db.settings[key] } : null, error: null }),
          }),
        }),
        upsert: async (row: { key: string; value: string }) => {
          if (db.failWrite) return { error: new Error('write failed') };
          db.writes.push(row);
          db.settings[row.key] = row.value;
          return { error: null };
        },
      }
      : {
        // A count query: the filters are recorded when it is awaited.
        select: (_cols: string, options: unknown) => {
          const filters: unknown[] = [];
          const query = {
            in: (_col: string, statuses: string[]) => { filters.push(statuses); return query; },
            or: (filter: string) => { filters.push(filter); return query; },
            eq: (col: string, value: string) => { filters.push(`${col}=${value}`); return query; },
            then: (resolve: (answer: unknown) => void) => {
              db.countFilters.push([table, options, ...filters]);
              resolve(db.failCounts
                ? { count: null, error: new Error('count failed') }
                : { count: db.counts[table], error: null });
            },
          };
          return query;
        },
      },
  },
}));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ discordGuildId: '', bookingUrl: '' }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { ModuleSettings } from './ModuleSettings';
import { InstructorBillingSettings } from './InstructorBillingSettings';

const billing = (over: object = {}) =>
  JSON.stringify({ v: 1, enabled: false, feeCents: 15000, currency: 'SEK', creditDays: 30, pricesIncludeTax: true, ...over });
const teamMode = (enabled: boolean) => JSON.stringify({ v: 1, enabled });
const saved = () => JSON.parse(db.settings.instructor_billing);

const show = (ui: ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const box = () => screen.getByRole('checkbox', { name: /Instructor fees/ });

beforeEach(async () => {
  await i18n.changeLanguage('en');
  toast.success.mockClear();
  toast.error.mockClear();
  Object.assign(db, {
    settings: { team_mode: teamMode(true), instructor_billing: billing() },
    counts: { instructor_fees: 0, instructor_statements: 0 },
    failSettings: false, failWrite: false, failCounts: false, countFilters: [], writes: [],
  });
});

describe('ModuleSettings: the instructor fees', () => {
  it('writes instructor_billing.enabled, not modules, and keeps the price and terms', async () => {
    show(<ModuleSettings />);
    await waitFor(() => expect(box()).toBeEnabled());
    expect(box()).not.toBeChecked();
    expect(screen.getByText(/Saved price: 150.SEK per enrolment/)).toBeInTheDocument();
    fireEvent.click(box());
    await waitFor(() => expect(box()).toBeChecked());
    expect(db.writes.map((w) => w.key)).toEqual(['instructor_billing']);
    expect(saved()).toEqual(JSON.parse(billing({ enabled: true })));
  });

  it('keeps a price that was changed in the database after the page loaded', async () => {
    show(<ModuleSettings />);
    await waitFor(() => expect(box()).toBeEnabled());
    db.settings.instructor_billing = billing({ feeCents: 99900, creditDays: 7 });
    fireEvent.click(box());
    await waitFor(() => expect(db.writes).toHaveLength(1));
    expect(saved()).toMatchObject({ enabled: true, feeCents: 99900, creditDays: 7 });
  });

  it('writes nothing and shows an error when the latest row cannot be read', async () => {
    show(<ModuleSettings />);
    await waitFor(() => expect(box()).toBeEnabled());
    db.failSettings = true;
    fireEvent.click(box());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(db.writes).toEqual([]);
    expect(box()).not.toBeChecked();
  });

  it('shows an error and keeps the old value when the write fails', async () => {
    show(<ModuleSettings />);
    await waitFor(() => expect(box()).toBeEnabled());
    db.failWrite = true;
    fireEvent.click(box());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.success).not.toHaveBeenCalled();
    expect(box()).not.toBeChecked();
  });

  it('is off and says that a price is missing when nothing is saved', async () => {
    delete db.settings.instructor_billing;
    show(<ModuleSettings />);
    expect(await screen.findByText(/No price is set/)).toBeInTheDocument();
    expect(box()).not.toBeChecked();
  });

  it('cannot be turned on without team mode, and says why', async () => {
    db.settings.team_mode = teamMode(false);
    show(<ModuleSettings />);
    expect(await screen.findByText(/Requires team mode/)).toBeInTheDocument();
    expect(box()).toBeDisabled();
  });

  it('can still be turned off without team mode', async () => {
    db.settings.team_mode = teamMode(false);
    db.settings.instructor_billing = billing({ enabled: true });
    show(<ModuleSettings />);
    expect(await screen.findByText(/fees are still being charged/)).toBeInTheDocument();
    expect(box()).toBeChecked();
    fireEvent.click(box());
    await waitFor(() => expect(saved().enabled).toBe(false));
    await waitFor(() => expect(box()).toBeDisabled());
  });

  it('says that the Fees tab stays while something is unsettled', async () => {
    db.settings.instructor_billing = billing({ enabled: true });
    db.counts.instructor_statements = 1;
    show(<ModuleSettings />);
    expect(await screen.findByText(/If you turn this off, only new enrolments stop being charged/)).toBeInTheDocument();
    expect(db.countFilters).toEqual([
      ['instructor_fees', { count: 'exact', head: true }, ['pending', 'billed'], 'status.eq.billed,instructor_id.not.is.null'],
      ['instructor_statements', { count: 'exact', head: true }, ['open', 'invoiced']],
    ]);
    fireEvent.click(box());
    expect(await screen.findByText(/so the Fees tab stays for you.*and for each instructor until they have settled their own/)).toBeInTheDocument();
  });

  it('says when unsettled fees could not be checked', async () => {
    db.failCounts = true;
    show(<ModuleSettings />);
    expect(await screen.findByText(/Could not check for unsettled fees/)).toBeInTheDocument();
  });
});

describe('InstructorBillingSettings', () => {
  const save = () => screen.getByRole('button', { name: 'Save' });

  it('saves the price without touching a switch that was changed after the page loaded', async () => {
    show(<InstructorBillingSettings onGoToModules={() => {}} />);
    await waitFor(() => expect(screen.getByLabelText('Fee per enrollment')).toHaveValue('150'));
    db.settings.instructor_billing = billing({ enabled: true });
    fireEvent.change(screen.getByLabelText('Fee per enrollment'), { target: { value: '200' } });
    fireEvent.click(save());
    await waitFor(() => expect(db.writes).toHaveLength(1));
    expect(saved()).toEqual(JSON.parse(billing({ enabled: true, feeCents: 20000 })));
    expect(await screen.findByText(/The fee is charged for new enrolments/)).toBeInTheDocument();
  });

  it('writes nothing when the latest row cannot be read', async () => {
    show(<InstructorBillingSettings onGoToModules={() => {}} />);
    await waitFor(() => expect(save()).toBeEnabled());
    db.failSettings = true;
    fireEvent.click(save());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(db.writes).toEqual([]);
  });

  it('works without team mode and points to Modules for the switch', async () => {
    db.settings.team_mode = teamMode(false);
    const onGoToModules = vi.fn();
    show(<InstructorBillingSettings onGoToModules={onGoToModules} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Settings → Modules' }));
    expect(onGoToModules).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('checkbox', { name: 'Charge a fee' })).toBeNull();
  });
});
