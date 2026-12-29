// Marketing requires explicit consent. Keep in sync with src/lib/emailCategories.ts.
//
// - kursinfo: always on (practical info about what one bought/registered for), never filtered.
// - kursaktiviteter: on until the recipient unsubscribes (row with opted_in = false).
// - nyheter, marknadsforing, nykurser: require a row with opted_in = true (opt-in). Missing row = no.
//
// Consent is created by the registration checkbox (handle_new_user), the profile settings and
// the newsletter checkbox in the freebie form/the Cal.com question for leads with an account.

export const OPT_IN_CATEGORIES = ['nyheter', 'marknadsforing', 'nykurser'] as const;

export function isOptInCategory(category: string): boolean {
  return (OPT_IN_CATEGORIES as readonly string[]).includes(category);
}

type Rows = PromiseLike<{ data: Array<{ user_id: string }> | null; error: unknown }>;
type PrefsQuery = { select(c: string): { eq(c: string, v: unknown): { eq(c: string, v: unknown): Rows } } };
export type PrefsDb = { from(table: 'email_preferences'): PrefsQuery };

async function userIds(db: PrefsDb, category: string, optedIn: boolean): Promise<Set<string>> {
  const { data, error } = await db.from('email_preferences').select('user_id').eq('category', category).eq('opted_in', optedIn);
  if (error) throw new Error('Kunde inte läsa e-postinställningar: ' + String((error as { message?: string }).message ?? error));
  return new Set((data ?? []).map((r) => r.user_id));
}

/** Users who explicitly said yes to the category. Errors are thrown: better no send than the wrong recipient. */
export function loadOptedIn(db: PrefsDb, category: string): Promise<Set<string>> {
  return userIds(db, category, true);
}

/** Users who have unsubscribed from the category. */
export function loadOptedOut(db: PrefsDb, category: string): Promise<Set<string>> {
  return userIds(db, category, false);
}

/**
 * Which accounts (user_id) get a send in the category? `kursinfo` ⇒ everyone; opt-in categories ⇒ only those
 * with a yes; others ⇒ everyone except those who said no.
 */
export async function filterByCategory<T>(db: PrefsDb, category: string, items: T[], userIdOf: (t: T) => string | null): Promise<T[]> {
  if (category === 'kursinfo') return items;
  if (isOptInCategory(category)) {
    const yes = await loadOptedIn(db, category);
    return items.filter((t) => { const id = userIdOf(t); return id !== null && yes.has(id); });
  }
  const no = await loadOptedOut(db, category);
  return items.filter((t) => { const id = userIdOf(t); return id === null || !no.has(id); });
}
