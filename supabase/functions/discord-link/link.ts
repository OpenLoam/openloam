// The parts of discord-link that decide something, without Discord, Supabase and Deno.serve so that they can be tested.
import { signStateWith, verifyStatePayload } from '../_shared/signedState.ts';

export type LinkResult = 'linked' | 'already_linked' | 'taken' | 'expired' | 'wrong_account' | 'error';

const DISCORD_ID = /^\d{17,20}$/;
/** Time from Discord's answer until the profile page has confirmed it: one redirect. */
const PROOF_TTL_SEC = 120;

/** State for the way to Discord and back. A proof is not a state. */
export async function stateUser(secret: string, state: string): Promise<string | null> {
  const payload = await verifyStatePayload(secret, state);
  return payload && !('d' in payload) ? payload.u : null;
}

/** Proof that Discord has approved `discordId` in a flow that `userId` started. */
export function signProof(secret: string, userId: string, discordId: string): Promise<string> {
  return signStateWith(secret, userId, { d: discordId }, PROOF_TTL_SEC);
}

export interface LinkDb {
  /** The profile's Discord id, null without one, undefined when there is no profile. */
  linkedId(userId: string): Promise<string | null | undefined>;
  isTaken(discordId: string, userId: string): Promise<boolean>;
  save(userId: string, discordId: string): Promise<'ok' | 'taken' | 'error'>;
}

/**
 * Saves the link. `userId` is the signed-in person who asks, and must be the one who started the flow. Whoever
 * approves in Discord and whoever gets the link are then always in the same browser.
 */
export async function confirmLink(db: LinkDb, secret: string, userId: string, proof: unknown): Promise<LinkResult> {
  const payload = typeof proof === 'string' ? await verifyStatePayload(secret, proof) : null;
  if (!payload) return 'expired';
  const discordId = payload.d;
  if (typeof discordId !== 'string' || !DISCORD_ID.test(discordId)) return 'error';
  if (payload.u !== userId) return 'wrong_account';

  const current = await db.linkedId(userId);
  if (current === undefined) return 'error';
  if (current === discordId) return 'linked';
  // Another account must be unlinked first, so that its roles are removed.
  if (current) return 'already_linked';
  if (await db.isTaken(discordId, userId)) return 'taken';
  const saved = await db.save(userId, discordId);
  return saved === 'ok' ? 'linked' : saved;
}

export interface UnlinkDb {
  linkedId(userId: string): Promise<string | null | undefined>;
  /** Roles the site has given in its courses, and still has on record. */
  activeRoles(userId: string): Promise<{ id: string; discord_role_id: string | null }[]>;
  markRoleRemoved(rowId: string): Promise<void>;
  clear(userId: string): Promise<void>;
}

/**
 * Takes the roles away before the account is unlinked: afterwards nobody knows which Discord account had them.
 * False = Discord did not answer as it should. The account then stays linked, so that it can be tried again.
 * `removeRole` null = Discord is not configured on the server, and there is nothing to remove with.
 */
export async function unlinkDiscord(
  db: UnlinkDb,
  removeRole: ((discordId: string, roleId: string) => Promise<boolean>) | null,
  memberRoleId: string,
  userId: string,
): Promise<boolean> {
  const discordId = await db.linkedId(userId);
  if (discordId && removeRole) {
    for (const row of await db.activeRoles(userId)) {
      if (row.discord_role_id && !(await removeRole(discordId, row.discord_role_id))) return false;
      await db.markRoleRemoved(row.id);
    }
    if (memberRoleId && !(await removeRole(discordId, memberRoleId))) return false;
  }
  await db.clear(userId);
  return true;
}
