/**
 * Team mode: shows or hides the instructor role in the
 * admin UI. Stored as JSON in `admin_settings.team_mode` (`v: 1`). The table is publicly
 * readable, so nothing sensitive here.
 *
 * Off (default) ⇒ no instructor controls in admin (no checkbox in the user list,
 * no instructor column or instructor management per course). Hiding, not access control:
 * instructors that already exist keep their permission in the database until the admin revokes it.
 */
export const TEAM_MODE_KEY = 'team_mode';

export type TeamMode = { v: 1; enabled: boolean };

export const DEFAULT_TEAM_MODE: TeamMode = { v: 1, enabled: false };

/** Crash-safe: missing, broken or unknown version ⇒ off. Only an explicit `true` turns it on. */
export function parseTeamMode(raw: string | null | undefined): TeamMode {
  if (!raw) return DEFAULT_TEAM_MODE;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || p.v !== 1) return DEFAULT_TEAM_MODE;
    return { v: 1, enabled: p.enabled === true };
  } catch {
    return DEFAULT_TEAM_MODE;
  }
}

export function serializeTeamMode(mode: TeamMode): string {
  return JSON.stringify({ v: 1, enabled: !!mode.enabled });
}

/**
 * The warning when the admin turns off team mode and instructors remain. Gives the number to
 * show, or 0 when no warning is needed.
 */
export function instructorsLeftWhenDisabling(nextEnabled: boolean, instructorCount: number): number {
  return !nextEnabled && instructorCount > 0 ? instructorCount : 0;
}
