import { EMAIL_TEXT, emailLocale, fill, type EmailLang } from './emailI18n.ts';
import { escapeHtml } from './escapeHtml.ts';

export interface WelcomeCohort {
  name: string | null;
  start_date: string | null;
  self_paced?: boolean | null;
  /** 'cohort_start' (common start, default) or 'enrolled_at' (individual start). */
  drip_base?: string | null;
}

/**
 * The sentence about when the participant can start, in the welcome mail. One sentence per mode,
 * so that the mail never says both "start right away" and "the cohort starts":
 *   - no cohort           ⇒ the course is open, start whenever you want
 *   - self-paced          ⇒ start right away at your own pace (no name or date)
 *   - cohort, in the future ⇒ the cohort starts <date>; common start ⇒ the course opens then (same
 *                           rule as getModuleAvailability), individual start ⇒ start right away
 *   - cohort, has started ⇒ the cohort started <date>, start right away
 * The name is escaped (may come from the admin or an imported course). `stepwise` = some module has
 * drip (`available_after_days`/`available_from`).
 */
export function welcomeTimingSentence(
  cohort: WelcomeCohort | null,
  lang: EmailLang,
  stepwise: boolean,
  now: Date = new Date(),
): string {
  const t = EMAIL_TEXT[lang].cohort;
  // Without a start date only self-paced is possible per the CHECK; otherwise the same text as without a cohort.
  if (cohort?.self_paced) return t.ownPace;
  if (!cohort?.start_date) return t.open;
  const label = cohort.name ? `<strong>${escapeHtml(cohort.name)}</strong> ` : '';
  const date = new Date(cohort.start_date).toLocaleDateString(emailLocale(lang), { year: 'numeric', month: 'long', day: 'numeric' });
  // Compares dates (YYYY-MM-DD), not times: the start day counts as started.
  const started = cohort.start_date.slice(0, 10) <= now.toISOString().slice(0, 10);
  if (started) return fill(t.started, { name: label, date });

  const shared = cohort.drip_base !== 'enrolled_at';
  const opening = shared
    ? (stepwise ? t.opensStepwise : t.opens)
    : (stepwise ? t.startNowStepwise : t.startNow);
  return `${fill(t.starts, { name: label, date })} ${opening}`;
}
