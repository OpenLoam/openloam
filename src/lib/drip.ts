/**
 * Drip: is a module unlocked for the participant? Used by AppCourse and AppLesson.
 * The Deno port is in supabase/functions/_shared/drip.ts (Discord module role); change both.
 *
 * Rules:
 * - `available_after_days` is counted from the cohort's start date (drip_base = cohort_start, the default,
 *   with the enrolment date as fallback) or from the enrolment date (drip_base = enrolled_at).
 * - `available_from` is a fixed date. If the module has both, the later one applies.
 * - **Common start:** a cohort with drip_base = cohort_start and a start date opens
 *   nothing before the start date, even modules without settings of their own. Individual start and
 *   self-paced (always enrolled_at) are not affected.
 * - None of the above ⇒ unlocked.
 *
 * The lock is a UI rule (like drip otherwise); lesson RLS does not check dates.
 */
export type DripBase = 'cohort_start' | 'enrolled_at';

export interface DripModule {
  available_after_days?: number | null;
  available_from?: string | null;
}

export function getModuleAvailability(
  mod: DripModule,
  enrolledAt: string | null,
  cohortStartDate: string | null,
  dripBase: DripBase,
  now: Date = new Date(),
): { available: boolean; availableAt: Date | null } {
  let availableAt: Date | null = null;
  const later = (d: Date) => { if (!availableAt || d > availableAt) availableAt = d; };

  if (mod.available_after_days != null) {
    const base = dripBase === 'enrolled_at' && enrolledAt
      ? new Date(enrolledAt)
      : new Date(cohortStartDate ?? enrolledAt ?? now.toISOString());
    base.setDate(base.getDate() + mod.available_after_days);
    later(base);
  }
  if (mod.available_from != null) later(new Date(mod.available_from));
  if (dripBase === 'cohort_start' && cohortStartDate) later(new Date(cohortStartDate));

  if (!availableAt) return { available: true, availableAt: null };
  return { available: now >= availableAt, availableAt };
}
