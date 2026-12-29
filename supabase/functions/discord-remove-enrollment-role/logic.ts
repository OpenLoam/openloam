// Removes a removed participant's Discord module role. Extracted from index.ts so that
// it can be tested without Discord, Supabase and Deno.serve.

export { removeRoleTolerant } from '../_shared/discordRoles.ts';

export interface RoleRow { id: string; discord_role_id: string | null }

/** The smallest possible interface to the database (service role). */
export interface RolesDb {
  /** The enrollment's status for (user, course), or null if the row is missing. */
  enrollmentStatus(userId: string, courseId: string): Promise<string | null>;
  /** The profile's linked Discord id (set via OAuth in discord-link), or null. */
  discordUserId(userId: string): Promise<string | null>;
  /** Active rows (removed_at IS NULL) in discord_user_roles for user + course. */
  activeRoles(userId: string, courseId: string): Promise<RoleRow[]>;
  markRoleRemoved(rowId: string): Promise<void>;
}

export type RemoveResult =
  | { ok: true; status: 'removed'; rolesRemoved: number }
  | { ok: false; status: 'not_removed' | 'discord_failed'; rolesRemoved: number };

/**
 * Removes the participant's module role(s) in the course. Only touches an enrollment that already has status
 * 'removed' or 'cancelled' (otherwise the function could be used to strip roles from active participants).
 * Without a linked Discord account the rows are only marked as removed in the database.
 */
export async function removeEnrollmentRoles(
  db: RolesDb,
  removeRole: (discordUserId: string, roleId: string) => Promise<boolean>,
  userId: string,
  courseId: string,
): Promise<RemoveResult> {
  const status = await db.enrollmentStatus(userId, courseId);
  // 'cancelled' = cancelled invoice: access has ended in the same way as on removal.
  if (status !== 'removed' && status !== 'cancelled') {
    return { ok: false, status: 'not_removed', rolesRemoved: 0 };
  }

  const rows = await db.activeRoles(userId, courseId);
  if (rows.length === 0) return { ok: true, status: 'removed', rolesRemoved: 0 };

  const discordUserId = await db.discordUserId(userId);
  let removed = 0;
  let failed = false;
  for (const row of rows) {
    if (discordUserId && row.discord_role_id) {
      if (!(await removeRole(discordUserId, row.discord_role_id))) { failed = true; continue; }
    }
    await db.markRoleRemoved(row.id);
    removed++;
  }
  return failed
    ? { ok: false, status: 'discord_failed', rolesRemoved: removed }
    : { ok: true, status: 'removed', rolesRemoved: removed };
}
