import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  count: { count: 0 as number | null, error: null as unknown },
  del: { data: [] as { id: string }[] | null, error: null as unknown },
  calls: [] as unknown[][],
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      select: (...args: unknown[]) => {
        h.calls.push([table, 'select', ...args]);
        return { eq: (...eq: unknown[]) => { h.calls.push([table, 'eq', ...eq]); return { limit: async () => h.count }; } };
      },
      delete: () => ({ eq: () => ({ select: async () => h.del }) }),
    }),
  },
}));

import { countCohortEnrollments, deleteCohort, isCohortInUseError } from './cohortDeletion';

beforeEach(() => {
  h.count = { count: 0, error: null };
  h.del = { data: [{ id: 'c1' }], error: null };
  h.calls = [];
});

describe('countCohortEnrollments', () => {
  it('counts every row in the cohort, with no filter on status', async () => {
    h.count = { count: 4, error: null };
    expect(await countCohortEnrollments('c1')).toBe(4);
    expect(h.calls.filter((c) => c[1] === 'eq')).toEqual([['enrollments', 'eq', 'cohort_id', 'c1']]);
  });

  it('throws instead of returning zero when the count fails or is missing', async () => {
    h.count = { count: null, error: { message: 'timeout' } };
    await expect(countCohortEnrollments('c1')).rejects.toThrow('timeout');
    h.count = { count: null, error: null };
    await expect(countCohortEnrollments('c1')).rejects.toThrow();
  });
});

describe('deleteCohort', () => {
  it('reports success only when a row was deleted', async () => {
    expect(await deleteCohort('c1')).toEqual({ status: 'deleted' });
    h.del = { data: [], error: null };
    expect(await deleteCohort('c1')).toEqual({ status: 'not_deleted' });
  });

  it.each([
    ['pending, refunded … (NOT NULL)', { code: '23502', message: 'null value', hint: null }],
    ['free, paid, invoiced (the capacity trigger)', { code: 'P0001', message: 'Omgången hör inte till kursen.', hint: 'cohort_mismatch' }],
  ])('recognises enrolments that arrived in the meantime: %s', async (_name, error) => {
    expect(isCohortInUseError(error)).toBe(true);
    h.del = { data: null, error };
    h.count = { count: 2, error: null };
    expect(await deleteCohort('c1')).toEqual({ status: 'in_use', count: 2 });
  });

  it('gives no number when the enrolments cannot be counted or seen', async () => {
    h.del = { data: null, error: { code: '23502', message: 'null value' } };
    h.count = { count: null, error: { message: 'timeout' } };
    expect(await deleteCohort('c1')).toEqual({ status: 'in_use', count: null });
    h.count = { count: 0, error: null };
    expect(await deleteCohort('c1')).toEqual({ status: 'in_use', count: null });
  });

  it('passes on any other database error', async () => {
    h.del = { data: null, error: { code: '42501', message: 'permission denied' } };
    expect(await deleteCohort('c1')).toEqual({ status: 'error', message: 'permission denied' });
  });
});
