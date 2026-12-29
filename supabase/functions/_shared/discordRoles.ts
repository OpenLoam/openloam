// Taking a role away in Discord. Shared by the functions that end someone's access there.

/**
 * Removes a role via Discord. 404 (Unknown Member/Role: the person has left the server) counts
 * as success, so that the row in discord_user_roles still gets removed_at; otherwise
 * discord-assign-module-role would later answer "role already assigned" and not hand out the role.
 * Local instead of removeGuildRole in _shared, whose behavior other callers rely on.
 */
export async function removeRoleTolerant(
  bot: (path: string, method: 'DELETE') => Promise<Response>,
  guildId: string,
  discordUserId: string,
  roleId: string,
): Promise<boolean> {
  const res = await bot(`/guilds/${guildId}/members/${discordUserId}/roles/${roleId}`, 'DELETE');
  if (res.ok || res.status === 204 || res.status === 404) return true;
  console.error('[discord] removeRole', res.status, await res.text());
  return false;
}
