/**
 * Email categories and consent. Keep in sync with
 * `supabase/functions/_shared/marketingConsent.ts`.
 *
 * - `kursinfo`: always on (practical info), cannot be opted out of.
 * - `kursaktiviteter`: on until the user opts out.
 * - `nyheter`, `marknadsforing`, `nykurser`: marketing, requires an explicit yes (opt-in).
 *   A missing row in `email_preferences` means no.
 */
export const OPT_IN_CATEGORIES = ['nyheter', 'marknadsforing', 'nykurser'] as const;

export function isOptInCategory(category: string): boolean {
  return (OPT_IN_CATEGORIES as readonly string[]).includes(category);
}

/** The state for a category when the user has no row: opt-in ⇒ off, otherwise on. */
export function defaultEmailOptIn(category: string): boolean {
  return !isOptInCategory(category);
}
