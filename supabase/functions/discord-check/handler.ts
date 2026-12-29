// Logic for discord-check, separate from index.ts so it can be tested with a mocked fetch.
//
// Rule for the answer: true/false and lists only for what Discord (or the database) really said.
// Whatever could not be checked (timeout, 429, 5xx, unexpected answer) is null, with the reason in
// `incomplete`, so the admin never sees a false error or a false OK.
// The token is never returned or logged, and errors from fetch are not logged as text.
import { requireAdmin } from '../_shared/authz.ts';
import { discordBotFetch } from '../_shared/discord.ts';
import { notConfigured } from '../_shared/integration.ts';
import {
  type DiscordRole,
  highestRole,
  isRoleAbove,
  missingBotPermissions,
} from '../_shared/discordPermissions.ts';

const TIMEOUT_MS = 6000;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export type IncompleteReason = 'rate_limited' | 'discord_unavailable' | 'database';

/** Keep in sync with `DiscordCheckResult` in src/lib/discordCheck.ts. null = could not be checked. */
export interface DiscordCheckResult {
  token_ok: boolean | null;
  bot_name: string | null;
  server_id: 'ok' | 'missing' | 'invalid' | null;
  /** Where the server ID in use comes from: the secret DISCORD_GUILD_ID wins over the admin setting. null = none found. */
  server_id_source: 'secret' | 'setting' | null;
  in_guild: boolean | null;
  missing_permissions: string[] | null;
  /** Roles the platform hands out that are not below the bot's highest role. */
  role_below: string[] | null;
  /** Roles the platform hands out that are gone from the server or owned by an integration. */
  unusable_roles: string[] | null;
  /** How many roles the platform hands out (0 = nothing to compare yet). */
  roles_checked: number | null;
  /** DISCORD_MEMBER_ROLE_ID exists in Supabase; otherwise the member role is not part of the check. */
  member_role_configured: boolean;
  oauth_configured: boolean;
  incomplete: IncompleteReason | null;
}

type Answer =
  | { kind: 'ok'; data: unknown }
  | { kind: 'unauthorized' }
  | { kind: 'not_in_guild' }
  | { kind: 'bad_id' }
  | { kind: 'unknown'; reason: IncompleteReason };

// Discord's error codes that mean "the bot is not in this server".
const UNKNOWN_GUILD = 10004;
const UNKNOWN_MEMBER = 10007;
const MISSING_ACCESS = 50001;
const INVALID_FORM_BODY = 50035;

async function askDiscord(path: string, step: string): Promise<Answer> {
  let status = 0;
  let body: unknown = null;
  try {
    const res = await discordBotFetch(path, 'GET', undefined, AbortSignal.timeout(TIMEOUT_MS));
    status = res.status;
    body = await res.json().catch(() => null);
  } catch (e) {
    console.warn(`[discord-check] ${step}: no answer (${e instanceof Error ? e.name : 'error'})`);
    return { kind: 'unknown', reason: 'discord_unavailable' };
  }
  if (status === 200 && body !== null) return { kind: 'ok', data: body };
  if (status === 401) return { kind: 'unauthorized' };
  console.warn(`[discord-check] ${step}: status ${status}`);
  if (status === 429) return { kind: 'unknown', reason: 'rate_limited' };
  // Only Discord's own error codes count as an answer. A bare 403/404 may come from a proxy.
  const code = (body as { code?: unknown } | null)?.code;
  if (status === 404 && (code === UNKNOWN_GUILD || code === UNKNOWN_MEMBER)) return { kind: 'not_in_guild' };
  if (status === 403 && code === MISSING_ACCESS) return { kind: 'not_in_guild' };
  if (status === 400 && code === INVALID_FORM_BODY) return { kind: 'bad_id' };
  return { kind: 'unknown', reason: 'discord_unavailable' };
}

/** GET with service role. null = the database could not be read. */
async function readRows(path: string): Promise<Record<string, unknown>[] | null> {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  try {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

function parseRoles(data: unknown): DiscordRole[] | null {
  if (!Array.isArray(data)) return null;
  const roles: DiscordRole[] = [];
  for (const r of data as Partial<DiscordRole>[]) {
    if (typeof r?.id !== 'string' || typeof r.position !== 'number' ||
      typeof r.permissions !== 'string' || !/^\d+$/.test(r.permissions)) return null;
    roles.push({ id: r.id, name: r.name ?? r.id, position: r.position, permissions: r.permissions, managed: r.managed === true });
  }
  return roles;
}

/** A token with e.g. a line break in it cannot even be sent; that is a broken token, not a network error. */
function canBeSent(token: string): boolean {
  try {
    new Headers({ Authorization: `Bot ${token}` });
    return true;
  } catch {
    return false;
  }
}

interface HandedOutRole { id: string; name: string }

/** The roles the platform hands out: one per module plus the member role. */
async function handedOutRoles(memberRoleId: string): Promise<HandedOutRole[] | null> {
  const rows = await readRows('modules?discord_role_id=not.is.null&select=discord_role_id,discord_role_name');
  if (!rows) return null;
  const byId = new Map<string, HandedOutRole>();
  for (const row of rows) {
    const id = String(row.discord_role_id);
    byId.set(id, { id, name: String(row.discord_role_name ?? id) });
  }
  if (memberRoleId && !byId.has(memberRoleId)) byId.set(memberRoleId, { id: memberRoleId, name: memberRoleId });
  return [...byId.values()];
}

async function runCheck(): Promise<DiscordCheckResult> {
  const memberRoleId = Deno.env.get('DISCORD_MEMBER_ROLE_ID') ?? '';
  const result: DiscordCheckResult = {
    token_ok: null,
    bot_name: null,
    server_id: null,
    server_id_source: null,
    in_guild: null,
    missing_permissions: null,
    role_below: null,
    unusable_roles: null,
    roles_checked: null,
    member_role_configured: !!memberRoleId,
    oauth_configured: !!Deno.env.get('DISCORD_CLIENT_ID') && !!Deno.env.get('DISCORD_CLIENT_SECRET'),
    incomplete: null,
  };
  const tokenRejected = (): DiscordCheckResult => ({ ...result, token_ok: false, bot_name: null, in_guild: null });

  // Same order as the other Discord functions: secret first, then admin_settings. Not trimmed, because
  // the others use the value as it is and stray spaces would break them.
  let guildId = Deno.env.get('DISCORD_GUILD_ID') ?? '';
  let settingRead = true;
  if (!guildId) {
    const rows = await readRows('admin_settings?key=eq.discord_guild_id&select=value&limit=1');
    settingRead = rows !== null;
    guildId = typeof rows?.[0]?.value === 'string' ? rows[0].value : '';
  }
  if (guildId) result.server_id_source = Deno.env.get('DISCORD_GUILD_ID') ? 'secret' : 'setting';
  if (!settingRead) result.incomplete = 'database';
  else if (!guildId) result.server_id = 'missing';
  else result.server_id = /^\d{15,20}$/.test(guildId) ? 'ok' : 'invalid';

  if (!canBeSent(Deno.env.get('DISCORD_BOT_TOKEN') ?? '')) return tokenRejected();
  const me = await askDiscord('/users/@me', 'bot user');
  if (me.kind === 'unauthorized') return tokenRejected();
  const bot = me.kind === 'ok' ? me.data as { id?: unknown; username?: unknown } : null;
  if (typeof bot?.id !== 'string') {
    return { ...result, incomplete: me.kind === 'unknown' ? me.reason : 'discord_unavailable' };
  }
  const botId = bot.id;
  result.token_ok = true;
  result.bot_name = typeof bot.username === 'string' ? bot.username : null;
  if (result.server_id !== 'ok') return result;

  const guild = await askDiscord(`/guilds/${guildId}`, 'server');
  if (guild.kind === 'unauthorized') return tokenRejected();
  if (guild.kind === 'not_in_guild') return { ...result, in_guild: false };
  if (guild.kind === 'bad_id') return { ...result, server_id: 'invalid' };
  if (guild.kind === 'unknown') return { ...result, incomplete: guild.reason };

  const [member, rolesAnswer, handedOut] = await Promise.all([
    askDiscord(`/guilds/${guildId}/members/${encodeURIComponent(botId)}`, 'member'),
    askDiscord(`/guilds/${guildId}/roles`, 'roles'),
    handedOutRoles(memberRoleId),
  ]);
  if (member.kind === 'unauthorized' || rolesAnswer.kind === 'unauthorized') return tokenRejected();
  if (member.kind === 'not_in_guild' || rolesAnswer.kind === 'not_in_guild') return { ...result, in_guild: false };
  result.in_guild = true;

  const failed = [member, rolesAnswer].find((a) => a.kind === 'unknown');
  const roles = rolesAnswer.kind === 'ok' ? parseRoles(rolesAnswer.data) : null;
  const memberRoleIds = member.kind === 'ok' ? (member.data as { roles?: unknown }).roles : null;
  // @everyone has the server's own id and is not listed on the member.
  const everyone = roles?.find((r) => r.id === guildId);
  if (!roles || !everyone || !Array.isArray(memberRoleIds)) {
    return { ...result, incomplete: failed?.kind === 'unknown' ? failed.reason : 'discord_unavailable' };
  }

  const isOwner = (guild.data as { owner_id?: unknown }).owner_id === botId;
  const botRoles = roles.filter((r) => memberRoleIds.includes(r.id));
  result.missing_permissions = missingBotPermissions([everyone, ...botRoles], isOwner);

  if (!handedOut) return { ...result, incomplete: 'database' };
  const top = highestRole(botRoles) ?? everyone;
  result.roles_checked = handedOut.length;
  result.role_below = [];
  result.unusable_roles = [];
  for (const wanted of handedOut) {
    const role = roles.find((r) => r.id === wanted.id);
    if (!role || role.managed || role.id === everyone.id) result.unusable_roles.push(role?.name ?? wanted.name);
    else if (!isOwner && !isRoleAbove(top, role)) result.role_below.push(role.name);
  }
  return result;
}

export async function handleDiscordCheck(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const auth = await requireAdmin(req);
    if (auth.ok === false) {
      return auth.reason === 'forbidden' ? json({ error: 'forbidden' }, 403) : json({ error: 'unauthorized' }, 401);
    }
    if (!Deno.env.get('DISCORD_BOT_TOKEN')) return notConfigured('discord', corsHeaders);
    return json(await runCheck());
  } catch (e) {
    console.error(`[discord-check] unexpected error (${e instanceof Error ? e.name : 'error'})`);
    return json({ error: 'internal_error' }, 500);
  }
}
