/**
 * The course catalogue's groups: ongoing/upcoming, self-paced and finished.
 * Pure logic without data fetching, so that the rule can be tested. Dates are compared as
 * ISO dates (YYYY-MM-DD) in the visitor's time zone.
 */
export type CatalogGroup = 'current' | 'selfPaced' | 'finished';

export const CATALOG_GROUPS: CatalogGroup[] = ['current', 'selfPaced', 'finished'];

export interface CatalogCohort {
  course_id: string;
  start_date: string | null;
  end_date: string | null;
  self_paced: boolean | null;
  enrollment_open: boolean | null;
}

/** The state of a cohort. Self-paced ones that are closed for enrolment count as finished. */
export function cohortGroup(cohort: CatalogCohort, today: string): CatalogGroup {
  if (cohort.self_paced) return cohort.enrollment_open ? 'selfPaced' : 'finished';
  if (cohort.end_date && cohort.end_date < today) return 'finished';
  // Without an end date: a cohort that has started and is closed for enrolment is finished.
  if (!cohort.end_date && cohort.start_date && cohort.start_date < today && !cohort.enrollment_open) return 'finished';
  return 'current';
}

/**
 * The course's group: ongoing/upcoming if any cohort is, otherwise self-paced if
 * any self-paced cohort is open, otherwise finished. A course without cohorts is shown
 * as ongoing (as before, nothing is hidden).
 */
export function courseGroup(cohorts: CatalogCohort[], today: string): CatalogGroup {
  if (cohorts.length === 0) return 'current';
  const groups = new Set(cohorts.map(c => cohortGroup(c, today)));
  if (groups.has('current')) return 'current';
  if (groups.has('selfPaced')) return 'selfPaced';
  return 'finished';
}

/** Splits the courses into groups, preserving order. */
export function groupCourses<T extends { id: string }>(
  courses: T[],
  cohorts: CatalogCohort[],
  today: string,
): Record<CatalogGroup, T[]> {
  const byCourse = new Map<string, CatalogCohort[]>();
  for (const c of cohorts) {
    const list = byCourse.get(c.course_id);
    if (list) list.push(c); else byCourse.set(c.course_id, [c]);
  }
  const out: Record<CatalogGroup, T[]> = { current: [], selfPaced: [], finished: [] };
  for (const course of courses) out[courseGroup(byCourse.get(course.id) ?? [], today)].push(course);
  return out;
}

/** Today's date as YYYY-MM-DD in local time. */
export function localIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
