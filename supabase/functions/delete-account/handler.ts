// Account deletion. Extracted from index.ts so it can be tested without Supabase, Discord
// and Deno.serve. Order matters: everything that needs the profile (Discord id, e-mail) runs
// BEFORE the auth user is deleted, because the delete cascades to profiles.
//
// Best-effort steps (Discord roles, pseudonymisation, the photo on the instructor page) never stop the deletion: failures are
// logged and returned as warnings. Stripe customers are not touched (needs Stripe calls).

export interface DeleteAccountDeps {
  /** The linked Discord user id of the profile (set via OAuth in discord-link), or null. */
  discordUserId(userId: string): Promise<string | null>;
  /** Discord role ids to remove: module roles (active rows) and, if configured, the member role. */
  discordRoleIds(userId: string): Promise<string[]>;
  /** False when bot token / guild id is missing: the role removal is skipped. */
  discordConfigured: boolean;
  /** Removes one guild role from a member. true = removed (or already gone). */
  removeDiscordRole(discordUserId: string, roleId: string): Promise<boolean>;
  /** RPC pseudonymize_account: deletes leads, anonymises reviews, clears payment e-mail. */
  pseudonymize(userId: string): Promise<void>;
  /** Removes the photo files of the person's instructor page. The page itself goes with the profile. */
  removeInstructorPhotos(userId: string): Promise<void>;
  /** auth.admin.deleteUser. Returns an error message, or null on success. */
  deleteUser(userId: string): Promise<string | null>;
}

export type DeleteAccountResult =
  | { ok: true; warnings: string[] }
  | { ok: false; error: string; warnings: string[] };

export async function deleteAccount(deps: DeleteAccountDeps, userId: string): Promise<DeleteAccountResult> {
  const warnings: string[] = [];

  // 1. Discord roles (skipped silently when Discord is not configured or the account is not linked).
  try {
    if (deps.discordConfigured) {
      const discordId = await deps.discordUserId(userId);
      if (discordId) {
        const roleIds = [...new Set(await deps.discordRoleIds(userId))];
        for (const roleId of roleIds) {
          if (!(await deps.removeDiscordRole(discordId, roleId))) warnings.push('discord_role_failed');
        }
      }
    }
  } catch (e) {
    console.error('[delete-account] Discord cleanup failed:', e);
    warnings.push('discord_failed');
  }

  // 2. Leads, review names, payment e-mail.
  try {
    await deps.pseudonymize(userId);
  } catch (e) {
    console.error('[delete-account] pseudonymize failed:', e);
    warnings.push('pseudonymize_failed');
  }

  // 3. The photo on the instructor page: a file in storage, which no foreign key deletes.
  try {
    await deps.removeInstructorPhotos(userId);
  } catch (e) {
    console.error('[delete-account] instructor photos failed:', e);
    warnings.push('instructor_photos_failed');
  }

  // 4. The account itself (cascades to profiles, enrollments, progress, instructor page, ...; payments and
  //    service purchases keep their rows with user_id = NULL, course invoices are kept without
  //    the enrolment by the trigger enrollments_detach_invoice).
  const err = await deps.deleteUser(userId);
  if (err) return { ok: false, error: err, warnings };
  return { ok: true, warnings };
}
