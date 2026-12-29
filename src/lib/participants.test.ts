import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));

import {
  bulkTargets, chunk, DEFAULT_FILTERS, emailParticipants, filterParticipants, lastActivity, ParticipantEmailError,
  participantsCsvRows, progressState, setEnrollmentsRemoved, sortParticipants, type ParticipantRow,
} from './participants';
import { csvField, slugForFile, toCsv } from './csv';

const NOW = new Date('2026-12-12T12:00:00Z');
const row = (over: Partial<ParticipantRow>): ParticipantRow => ({
  userId: 'u', name: null, email: null, enrolledAt: '2026-12-01T10:00:00Z', status: 'free', cohortId: 'h1', cohortName: 'Vår',
  lessonsDone: 0, lastLessonAt: null, seatReservedUntil: null, ...over,
});

const rows: ParticipantRow[] = [
  row({ userId: 'a', name: 'Ada Lind', email: 'ada@ex.test', lessonsDone: 0, enrolledAt: '2026-11-01T10:00:00Z' }),
  row({ userId: 'b', name: 'Bo Ek', email: 'bo@ex.test', status: 'paid', lessonsDone: 2, lastLessonAt: '2026-12-10T10:00:00Z' }),
  row({ userId: 'c', name: 'Cecilia', email: 'c@ex.test', status: 'invoiced', lessonsDone: 4, lastLessonAt: '2026-11-20T10:00:00Z', cohortId: 'h2' }),
  row({ userId: 'd', name: 'Dan', email: 'dan@ex.test', status: 'removed', lessonsDone: 1, lastLessonAt: '2026-10-01T10:00:00Z' }),
  row({ userId: 'e', name: null, email: 'eva@ex.test', status: 'refunded' }),
];
const ids = (list: ParticipantRow[]) => list.map((r) => r.userId);

describe('progressState and lastActivity', () => {
  it('counts the state', () => {
    expect(progressState(0, 0)).toBe('none');
    expect(progressState(0, 4)).toBe('notStarted');
    expect(progressState(2, 4)).toBe('inProgress');
    expect(progressState(4, 4)).toBe('completed');
    expect(progressState(5, 4)).toBe('completed');
  });
  it('latest activity falls back to the enrollment', () => {
    expect(lastActivity(rows[0])).toBe('2026-11-01T10:00:00Z');
    expect(lastActivity(rows[1])).toBe('2026-12-10T10:00:00Z');
  });
});

describe('filterParticipants', () => {
  const f = (over: Partial<typeof DEFAULT_FILTERS>) => ids(filterParticipants(rows, { ...DEFAULT_FILTERS, ...over }, 4, NOW));

  it('without a filter all are shown', () => expect(f({})).toEqual(['a', 'b', 'c', 'd', 'e']));
  it('status', () => {
    expect(f({ status: 'active' })).toEqual(['a', 'b', 'c']);
    expect(f({ status: 'removed' })).toEqual(['d']);
    expect(f({ status: 'other' })).toEqual(['e']);
  });
  it('progress', () => {
    expect(f({ progress: 'notStarted' })).toEqual(['a', 'e']);
    expect(f({ progress: 'inProgress' })).toEqual(['b', 'd']);
    expect(f({ progress: 'completed' })).toEqual(['c']);
  });
  it('a progress filter without lessons lets nothing through', () => {
    expect(ids(filterParticipants(rows, { ...DEFAULT_FILTERS, progress: 'notStarted' }, 0, NOW))).toEqual([]);
  });
  it('inactive for at least N days is counted from the latest lesson or enrollment', () => {
    expect(f({ inactiveDays: 14 })).toEqual(['a', 'c', 'd']);
    expect(f({ inactiveDays: 60 })).toEqual(['d']);
  });
  it('cohort and search (name or email, case-insensitive)', () => {
    expect(f({ cohortId: 'h2' })).toEqual(['c']);
    expect(f({ search: ' EVA ' })).toEqual(['e']);
    expect(f({ search: 'ek' })).toEqual(['b']);
  });
  it('the filters combine', () => expect(f({ status: 'active', progress: 'notStarted', inactiveDays: 30 })).toEqual(['a']));
});

describe('sortParticipants', () => {
  it('sorts', () => {
    expect(ids(sortParticipants(rows, 'oldest'))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids(sortParticipants(rows, 'newest'))).toEqual(['b', 'c', 'd', 'e', 'a']);
    expect(ids(sortParticipants(rows, 'name'))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids(sortParticipants(rows, 'activity'))).toEqual(['b', 'e', 'c', 'a', 'd']);
  });
  it('does not change the original', () => {
    const copy = [...rows];
    sortParticipants(rows, 'name');
    expect(rows).toEqual(copy);
  });
});

describe('bulkTargets', () => {
  it('email and removal apply to active ones, restoration to removed ones', () => {
    expect(ids(bulkTargets(rows, 'email'))).toEqual(['a', 'b', 'c']);
    expect(ids(bulkTargets(rows, 'remove'))).toEqual(['a', 'b', 'c']);
    expect(ids(bulkTargets(rows, 'restore'))).toEqual(['d']);
  });
});

describe('CSV', () => {
  it('quotes fields with comma, quotation mark and line break', () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('säg "hej"')).toBe('"säg ""hej"""');
    expect(csvField('rad\nrad')).toBe('"rad\nrad"');
    expect(csvField(null)).toBe('');
    expect(toCsv([['a', 1], ['b,c', null]])).toBe('a,1\n"b,c",');
    expect(slugForFile('Min kurs: Vår 2027!')).toBe('min-kurs-v-r-2027');
  });
  it('participantsCsvRows gives a header and one row per participant', () => {
    const labels = { name: 'Namn', email: 'E-post', status: 'Status', cohort: 'Omgång', lessonsDone: 'Klara', lessonsTotal: 'Totalt', progressPct: '%', signedUp: 'Anmäld', lastActivity: 'Senast' };
    const out = participantsCsvRows([rows[1]], 4, labels, (s) => s.toUpperCase());
    expect(out[0]).toEqual(['Namn', 'E-post', 'Status', 'Omgång', 'Klara', 'Totalt', '%', 'Anmäld', 'Senast']);
    expect(out[1]).toEqual(['Bo Ek', 'bo@ex.test', 'PAID', 'Vår', '2', '4', '50%', '2026-12-01', '2026-12-10']);
    expect(participantsCsvRows([rows[0]], 0, labels, (s) => s)[1][6]).toBe('');
  });
});

describe('calls', () => {
  beforeEach(() => { rpc.mockReset(); invoke.mockReset(); });

  it('chunk splits up', () => expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]));

  it('setEnrollmentsRemoved counts outcomes and cleans up Discord for removed ones', async () => {
    rpc.mockResolvedValue({ data: [{ user_id: 'a', result: 'removed' }, { user_id: 'b', result: 'not_active' }], error: null });
    invoke.mockResolvedValue({ data: null, error: null });
    const r = await setEnrollmentsRemoved('remove', 'c1', ['a', 'b']);
    expect(r).toEqual({ changed: ['a'], skipped: 1, cohortFull: 0 });
    expect(rpc).toHaveBeenCalledWith('remove_enrollments', { p_course: 'c1', p_users: ['a', 'b'] });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('discord-remove-enrollment-role', { body: { courseId: 'c1', userId: 'a' } });
  });

  it('restore: cohort_full is counted, no Discord', async () => {
    rpc.mockResolvedValue({ data: [{ user_id: 'a', result: 'restored' }, { user_id: 'b', result: 'cohort_full' }], error: null });
    const r = await setEnrollmentsRemoved('restore', 'c1', ['a', 'b']);
    expect(r).toEqual({ changed: ['a'], skipped: 0, cohortFull: 1 });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('RPC errors are thrown', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Unauthorized' } });
    await expect(setEnrollmentsRemoved('remove', 'c1', ['a'])).rejects.toThrow('Unauthorized');
  });

  it('emailParticipants sums up and throws the server\'s error code', async () => {
    invoke.mockResolvedValue({ data: { sent: 2, failed: 0, skippedInactive: 1, skippedOptOut: 1 }, error: null });
    expect(await emailParticipants('c1', ['a', 'b'], 'Ämne', 'Text')).toEqual({ sent: 2, failed: 0, skippedInactive: 1, skippedOptOut: 1 });
    expect(invoke).toHaveBeenCalledWith('send-participant-email', { body: { courseId: 'c1', userIds: ['a', 'b'], subject: 'Ämne', text: 'Text' } });

    invoke.mockResolvedValue({ data: null, error: { context: new Response(JSON.stringify({ error: 'daily_limit', remaining: 3 }), { status: 429 }) } });
    const err = await emailParticipants('c1', ['a'], 'Ä', 'T').catch((e) => e);
    expect(err).toBeInstanceOf(ParticipantEmailError);
    expect(err.code).toBe('daily_limit');
    expect(err.remaining).toBe(3);
  });
});
