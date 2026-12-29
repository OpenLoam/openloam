/** Admin tabs in menu order, the choices for the start view (Admin → Settings → Modules). */
export const ADMIN_START_TAB_CHOICES = [
  'tjanster', 'traffar', 'kurser', 'reflektioner', 'omdomen',
  'deltagare', 'betalningar', 'fakturor',
  'kampanjer', 'kuponger', 'epost',
  'blogg', 'sidor', 'media',
  'design', 'connections', 'installningar',
] as const;

/** Built-in start view, as before the setting existed. */
export const DEFAULT_ADMIN_START_TAB = 'kurser';

/**
 * The tab to open first: the chosen one if this user can see it, otherwise Courses,
 * otherwise Settings for admins (the same fallback Admin uses for a hidden tab).
 */
export function resolveStartTab(
  preferred: string | undefined,
  tabVisible: (tab: string) => boolean,
  isAdmin: boolean,
): string {
  if (preferred && tabVisible(preferred)) return preferred;
  if (tabVisible(DEFAULT_ADMIN_START_TAB)) return DEFAULT_ADMIN_START_TAB;
  return isAdmin ? 'installningar' : DEFAULT_ADMIN_START_TAB;
}
