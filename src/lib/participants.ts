import { supabase } from '@/integrations/supabase/client';
import { isActiveEnrollment } from '@/lib/enrollmentStatus';
import { readFunctionError } from '@/lib/functionError';

/**
 * The participant table for a course, shared by admin and instructors. Pure helpers for filters,
 * sorting, selection and CSV here; the calls for the bulk actions at the bottom. Hiding in the UI, not
 * access control: the RPCs remove_enrollments/restore_enrollments and the edge function
 * send-participant-email check the permission and which enrolments may be touched.
 */

export interface ParticipantRow {
  userId: string;
  name: string | null;
  email: string | null;
  enrolledAt: string;
  status: string;
  cohortId: string | null;
  cohortName: string | null;
  /** Completed lessons in the course. */
  lessonsDone: number;
  /** Most recently completed lesson (lesson_progress.completed_at), null if none. */
  lastLessonAt: string | null;
  /** Live seat reservation for a card purchase in progress. */
  seatReservedUntil: string | null;
}

export type StatusFilter = 'all' | 'active' | 'removed' | 'other';
export type ProgressFilter = 'all' | 'notStarted' | 'inProgress' | 'completed';
export type ParticipantSort = 'newest' | 'oldest' | 'name' | 'activity';

export interface ParticipantFilters {
  cohortId: string; // 'all' or the cohort's id
  status: StatusFilter;
  progress: ProgressFilter;
  /** No completed lesson (or enrolment) for at least this many days; null = off. */
  inactiveDays: number | null;
  search: string;
}

export const DEFAULT_FILTERS: ParticipantFilters = { cohortId: 'all', status: 'all', progress: 'all', inactiveDays: null, search: '' };
export const INACTIVE_DAY_OPTIONS = [7, 14, 30, 60] as const;

/** Latest activity in the course: the latest completed lesson, otherwise the enrolment. */
export function lastActivity(row: ParticipantRow): string {
  return row.lastLessonAt ?? row.enrolledAt;
}

export type ProgressState = 'none' | 'notStarted' | 'inProgress' | 'completed';

/** `none` when the course has no lessons. */
export function progressState(done: number, total: number): ProgressState {
  if (total <= 0) return 'none';
  if (done <= 0) return 'notStarted';
  return done >= total ? 'completed' : 'inProgress';
}

function statusGroup(status: string): Exclude<StatusFilter, 'all'> {
  if (isActiveEnrollment(status)) return 'active';
  if (status === 'removed') return 'removed';
  return 'other';
}

export function filterParticipants(rows: ParticipantRow[], f: ParticipantFilters, totalLessons: number, now: Date = new Date()): ParticipantRow[] {
  const q = f.search.trim().toLowerCase();
  const cutoff = f.inactiveDays != null ? now.getTime() - f.inactiveDays * 24 * 60 * 60 * 1000 : null;
  return rows.filter((r) => {
    if (f.cohortId !== 'all' && r.cohortId !== f.cohortId) return false;
    if (f.status !== 'all' && statusGroup(r.status) !== f.status) return false;
    if (f.progress !== 'all' && progressState(r.lessonsDone, totalLessons) !== f.progress) return false;
    if (cutoff != null && new Date(lastActivity(r)).getTime() > cutoff) return false;
    if (q && !(r.name ?? '').toLowerCase().includes(q) && !(r.email ?? '').toLowerCase().includes(q)) return false;
    return true;
  });
}

export function sortParticipants(rows: ParticipantRow[], sort: ParticipantSort, locale = 'sv'): ParticipantRow[] {
  const list = [...rows];
  const time = (s: string) => new Date(s).getTime();
  if (sort === 'oldest') list.sort((a, b) => time(a.enrolledAt) - time(b.enrolledAt));
  else if (sort === 'name') list.sort((a, b) => (a.name || a.email || '').localeCompare(b.name || b.email || '', locale));
  else if (sort === 'activity') list.sort((a, b) => time(lastActivity(b)) - time(lastActivity(a)));
  else list.sort((a, b) => time(b.enrolledAt) - time(a.enrolledAt));
  return list;
}

export type BulkAction = 'email' | 'remove' | 'restore';

/** Which of the selected rows a bulk action applies to (the same rules as enrollmentAction and the server). */
export function bulkTargets(rows: ParticipantRow[], action: BulkAction): ParticipantRow[] {
  if (action === 'restore') return rows.filter((r) => r.status === 'removed');
  return rows.filter((r) => isActiveEnrollment(r.status));
}

export interface CsvLabels {
  name: string; email: string; status: string; cohort: string; lessonsDone: string; lessonsTotal: string;
  progressPct: string; signedUp: string; lastActivity: string;
}

/** Rows for the CSV export. Dates in ISO-like `sv-SE` as in the other exports in admin. */
export function participantsCsvRows(rows: ParticipantRow[], totalLessons: number, labels: CsvLabels, statusLabel: (s: string) => string): string[][] {
  const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('sv-SE') : '');
  return [
    [labels.name, labels.email, labels.status, labels.cohort, labels.lessonsDone, labels.lessonsTotal, labels.progressPct, labels.signedUp, labels.lastActivity],
    ...rows.map((r) => [
      r.name ?? '',
      r.email ?? '',
      statusLabel(r.status),
      r.cohortName ?? '',
      String(r.lessonsDone),
      String(totalLessons),
      totalLessons > 0 ? `${Math.round((r.lessonsDone / totalLessons) * 100)}%` : '',
      day(r.enrolledAt),
      day(r.lastLessonAt),
    ]),
  ];
}

// ── Calls ─────────────────────────────────────────────────────────────────────

export interface BulkResult { changed: string[]; skipped: number; cohortFull: number }

/** Splits a list into chunks (the RPC takes at most 500, the edge function 500). */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Removes or restores several participants in a course. The Discord role is removed for each
 * removed one (best effort, as for a single removal: errors are ignored).
 */
export async function setEnrollmentsRemoved(action: 'remove' | 'restore', courseId: string, userIds: string[]): Promise<BulkResult> {
  const result: BulkResult = { changed: [], skipped: 0, cohortFull: 0 };
  const ok = action === 'remove' ? 'removed' : 'restored';
  for (const part of chunk(userIds, 500)) {
    const { data, error } = await supabase.rpc(action === 'remove' ? 'remove_enrollments' : 'restore_enrollments', {
      p_course: courseId,
      p_users: part,
    });
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      if (r.result === ok) result.changed.push(r.user_id);
      else if (r.result === 'cohort_full') result.cohortFull++;
      else result.skipped++;
    }
  }

  if (action === 'remove') {
    // A few at a time, so that a large removal does not open hundreds of calls at once.
    for (const part of chunk(result.changed, 5)) {
      await Promise.all(part.map((userId) =>
        supabase.functions.invoke('discord-remove-enrollment-role', { body: { courseId, userId } })
          .catch((e) => console.warn('discord-remove-enrollment-role failed:', e)),
      ));
    }
  }
  return result;
}

export interface EmailResult { sent: number; failed: number; skippedInactive: number; skippedOptOut: number }

export class ParticipantEmailError extends Error {
  constructor(public code: string, public remaining?: number) { super(code); }
}

export async function emailParticipants(courseId: string, userIds: string[], subject: string, text: string): Promise<EmailResult> {
  const total: EmailResult = { sent: 0, failed: 0, skippedInactive: 0, skippedOptOut: 0 };
  for (const part of chunk(userIds, 500)) {
    const { data, error } = await supabase.functions.invoke('send-participant-email', { body: { courseId, userIds: part, subject, text } });
    if (error) {
      const { code, payload } = await readFunctionError(error);
      throw new ParticipantEmailError(code, typeof payload.remaining === 'number' ? payload.remaining : undefined);
    }
    const r = (data ?? {}) as Partial<EmailResult>;
    total.sent += r.sent ?? 0;
    total.failed += r.failed ?? 0;
    total.skippedInactive += r.skippedInactive ?? 0;
    total.skippedOptOut += r.skippedOptOut ?? 0;
  }
  return total;
}
