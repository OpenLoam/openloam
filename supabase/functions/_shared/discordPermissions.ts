// What the platform's Discord bot must be allowed to do, and Discord's rules for reading it.
//
// Pure functions without Deno or network, so the frontend tests can compare the list with the
// help page (`docs/help/en/discord.md`, step 5): `src/test/discordPermissionsSync.test.ts`.
//
// Precision: the required bits are ordinary numbers (no BigInt literals, the edge runtime does not
// take them), but Discord sends a role's `permissions` as a decimal string with bits above 2^53,
// and JavaScript's `&` cuts numbers to 32 bits. The comparison therefore goes through `BigInt(...)` calls.

export interface DiscordPermission {
  /** The name in Discord's role settings, the same in the help pages. */
  name: string;
  bit: number;
}

/** Server-level permissions the bot needs. The help page's invite link asks for exactly these. */
export const REQUIRED_BOT_PERMISSIONS: readonly DiscordPermission[] = [
  { name: 'View Channels', bit: 1024 },                          // 1 << 10
  { name: 'Manage Channels', bit: 16 },                          // 1 << 4
  { name: 'Manage Roles', bit: 268435456 },                      // 1 << 28
  { name: 'Send Messages', bit: 2048 },                          // 1 << 11
  { name: 'Create Public Threads', bit: 34359738368 },           // 2 ** 35
  { name: 'Send Messages in Threads', bit: 274877906944 },       // 2 ** 38
  { name: 'Manage Threads', bit: 17179869184 },                  // 2 ** 34, for the moderated lesson tag
];

const ADMINISTRATOR = 8; // 1 << 3

export interface DiscordRole {
  id: string;
  name: string;
  position: number;
  /** Decimal string, can exceed Number.MAX_SAFE_INTEGER. */
  permissions: string;
  /** Owned by an integration or bot: nobody can hand it out. */
  managed: boolean;
}

function hasBit(permissions: string, bit: number): boolean {
  return (BigInt(permissions) & BigInt(bit)) !== BigInt(0);
}

/**
 * Names of the required permissions that none of the roles gives. `roles` = @everyone and the bot's
 * own roles. Administrator and server ownership give everything.
 */
export function missingBotPermissions(roles: readonly DiscordRole[], isOwner: boolean): string[] {
  const has = (bit: number) => roles.some((r) => hasBit(r.permissions, bit));
  if (isOwner || has(ADMINISTRATOR)) return [];
  return REQUIRED_BOT_PERMISSIONS.filter((p) => !has(p.bit)).map((p) => p.name);
}

/** Snowflakes are decimal strings above 2^53: compare as text, not as numbers. */
function isLowerId(a: string, b: string): boolean {
  return a.length === b.length ? a < b : a.length < b.length;
}

/** Discord's role order: higher position first, on a tie the older role (lower id) is higher. */
export function isRoleAbove(a: DiscordRole, b: DiscordRole): boolean {
  return a.position === b.position ? isLowerId(a.id, b.id) : a.position > b.position;
}

/** The highest of the roles, or null for an empty list (a bot with only @everyone). */
export function highestRole(roles: readonly DiscordRole[]): DiscordRole | null {
  return roles.reduce<DiscordRole | null>((top, r) => (top && isRoleAbove(top, r) ? top : r), null);
}
