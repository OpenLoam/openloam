// Display logic for course cohorts. Self-paced = no start, drip from enrolment.

export interface CohortLike {
  name?: string | null;
  start_date?: string | null;
  drip_base?: string | null;
  self_paced?: boolean | null;
}

/** The cohort's name. Self-paced ones without a name of their own are shown as `selfPacedLabel`. */
export function cohortDisplayName(cohort: CohortLike, selfPacedLabel: string): string {
  const name = cohort.name?.trim() ?? '';
  if (name) return name;
  return cohort.self_paced ? selfPacedLabel : '';
}

/** Drip base for a cohort. Self-paced ones always count from enrolment. */
export function cohortDripBase(cohort: CohortLike | null | undefined): 'cohort_start' | 'enrolled_at' {
  if (!cohort) return 'cohort_start';
  if (cohort.self_paced || cohort.drip_base === 'enrolled_at') return 'enrolled_at';
  return 'cohort_start';
}

/** The start date to show, or null (self-paced or missing date). */
export function cohortStartDate(cohort: CohortLike): string | null {
  return cohort.self_paced ? null : (cohort.start_date ?? null);
}
