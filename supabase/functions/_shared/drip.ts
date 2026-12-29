// Drip: is a module unlocked for the participant?
//
// Deno port of `getModuleAvailability` in src/lib/drip.ts (AppCourse and AppLesson)
// (frontend, Vite/TS cannot share a file with the Deno functions). Change the rules in all places.
// Difference: days are added in UTC here (the frontend uses local time), which can differ by at most one
// hour around daylight saving time. The server therefore gives a one-hour margin (`DST_GRACE_MS`), so it never
// locks a module that the frontend already shows as unlocked.
//
// Rules: `available_after_days` is counted from the cohort's start date (drip_base = cohort_start,
// default, with the enrollment date as fallback) or from the enrollment date (drip_base = enrolled_at).
// `available_from` is a fixed date. If the module has both, the latest applies.
// Common start: drip_base = cohort_start with a start date opens nothing before the start date.
// Neither ⇒ unlocked.

const DST_GRACE_MS = 60 * 60 * 1000;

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
  if (mod.available_after_days != null) {
    const base = dripBase === 'enrolled_at' && enrolledAt
      ? new Date(enrolledAt)
      : new Date(cohortStartDate ?? enrolledAt ?? now.toISOString());
    base.setUTCDate(base.getUTCDate() + mod.available_after_days);
    availableAt = base;
  }
  if (mod.available_from != null) {
    const f = new Date(mod.available_from);
    if (!availableAt || f > availableAt) availableAt = f;
  }
  if (dripBase === 'cohort_start' && cohortStartDate) {
    const start = new Date(cohortStartDate);
    if (!availableAt || start > availableAt) availableAt = start;
  }
  if (!availableAt) return { available: true, availableAt: null };
  return { available: now.getTime() + DST_GRACE_MS >= availableAt.getTime(), availableAt };
}
