/**
 * Setup guide in admin. The state is stored as JSON in `admin_settings.setup_guide`
 * (`v: 1`). The table is publicly readable, so nothing sensitive here — only the guide's status.
 *
 * - `pending` (default): the guide opens automatically for the admin.
 * - `skipped`: the admin has chosen "Skip the guide"; opens only from the button in the header.
 * - `completed`: the admin has gone through the guide to the end.
 *
 * "Continue later" changes nothing in the database; it only hides the guide for the browser session.
 */
export const SETUP_GUIDE_KEY = 'setup_guide';
export const SETUP_GUIDE_QUERY_KEY = ['setup-guide'] as const;
export const SETUP_GUIDE_SNOOZE_KEY = 'setup_guide_snoozed';

export type SetupGuideStatus = 'pending' | 'skipped' | 'completed';
export type SetupGuideState = { v: 1; status: SetupGuideStatus };

export const DEFAULT_SETUP_GUIDE: SetupGuideState = { v: 1, status: 'pending' };

const STATUSES: readonly SetupGuideStatus[] = ['pending', 'skipped', 'completed'];

/** Crash-safe: missing, broken or unknown version/status ⇒ `pending`. */
export function parseSetupGuide(raw: string | null | undefined): SetupGuideState {
  if (!raw) return DEFAULT_SETUP_GUIDE;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || p.v !== 1) return DEFAULT_SETUP_GUIDE;
    const status = STATUSES.find((s) => s === p.status);
    return { v: 1, status: status ?? 'pending' };
  } catch {
    return DEFAULT_SETUP_GUIDE;
  }
}

export function serializeSetupGuide(state: SetupGuideState): string {
  return JSON.stringify({ v: 1, status: state.status });
}

export const SETUP_STEPS = ['site', 'appearance', 'modules', 'course', 'payments', 'finish'] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number];

export type SetupFacts = {
  /** `admin_settings` as key → value. */
  settings: Record<string, string> | undefined;
  /** Number of courses, or `undefined` while it is being fetched. */
  courseCount: number | undefined;
  /** Course module on? Off ⇒ the course step is not counted. Default: on. */
  coursesEnabled?: boolean;
};

const filled = (v: string | undefined) => !!v && v.trim() !== '';

/**
 * Which steps are already done, so that the guide is meaningful also for existing sites.
 * `payments` and `finish` are informational and have no "done" status of their own.
 */
export function stepsDone(facts: SetupFacts): Record<SetupStepId, boolean> {
  const s = facts.settings ?? {};
  return {
    site: filled(s['site_name']) && filled(s['contact_email']),
    appearance: filled(s['design_tokens']) || filled(s['logo_url']),
    modules: filled(s['modules']),
    course: (facts.courseCount ?? 0) > 0,
    payments: false,
    finish: false,
  };
}

/** Number done of the steps that can be determined (all except the informational ones). */
export function doneCount(
  done: Record<SetupStepId, boolean>,
  opts: { coursesEnabled?: boolean } = {},
): { done: number; total: number } {
  const countable = SETUP_STEPS.filter(
    (id) => id !== 'payments' && id !== 'finish' && (id !== 'course' || opts.coursesEnabled !== false),
  );
  return { done: countable.filter((id) => done[id]).length, total: countable.length };
}

/**
 * Does the site look new? No course (if the course module is on) and no saved design. Unknown (data not
 * fetched) does not count as new, so an existing site never has the guide thrown up by mistake.
 */
export function looksNew(facts: SetupFacts): boolean {
  if (!facts.settings) return false;
  const coursesEnabled = facts.coursesEnabled !== false;
  if (coursesEnabled && facts.courseCount === undefined) return false;
  const done = stepsDone(facts);
  return !done.appearance && (!coursesEnabled || !done.course);
}

/** Should the guide open by itself? Only for an admin on a new site, when the state has been read and nothing else has been chosen. */
export function shouldAutoOpen(args: {
  isAdmin: boolean;
  isLoaded: boolean;
  guide: SetupGuideState;
  snoozed: boolean;
  /** `looksNew(facts)`: existing sites get the guide only via the button. */
  looksNew: boolean;
}): boolean {
  return args.isAdmin && args.isLoaded && args.guide.status === 'pending' && !args.snoozed && args.looksNew;
}
