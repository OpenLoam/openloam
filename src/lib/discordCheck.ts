import { supabase } from '@/integrations/supabase/client';
import { readFunctionError } from '@/lib/functionError';

/**
 * "Check Discord" in Admin → Connections. The answer comes from edge function `discord-check`;
 * keep the type in sync with its handler.ts. null = could not be checked (reason in `incomplete`).
 */
export type DiscordCheckResult = {
  token_ok: boolean | null;
  bot_name: string | null;
  server_id: 'ok' | 'missing' | 'invalid' | null;
  server_id_source: 'secret' | 'setting' | null;
  in_guild: boolean | null;
  missing_permissions: string[] | null;
  role_below: string[] | null;
  unusable_roles: string[] | null;
  roles_checked: number | null;
  member_role_configured: boolean;
  oauth_configured: boolean;
  incomplete: 'rate_limited' | 'discord_unavailable' | 'database' | null;
};

export type CheckState = 'ok' | 'fail' | 'unknown' | 'info';
export type CheckRow = { state: CheckState; key: string; params?: Record<string, string> };

/** The result as rows, each with a key under `discordCheck` in admin.json. Never "ok" for something unchecked. */
export function discordCheckRows(r: DiscordCheckResult): CheckRow[] {
  const rows: CheckRow[] = [];

  if (r.token_ok === null) rows.push({ state: 'unknown', key: 'token.unknown' });
  else if (r.token_ok) rows.push({ state: 'ok', key: 'token.ok', params: { name: r.bot_name ?? '?' } });
  else rows.push({ state: 'fail', key: 'token.fail' });

  if (r.server_id === 'missing') rows.push({ state: 'fail', key: 'server.missing' });
  else if (r.server_id === 'invalid') rows.push({ state: 'fail', key: 'server.invalid' });
  else if (r.in_guild === null) rows.push({ state: 'unknown', key: 'server.unknown' });
  else rows.push(r.in_guild ? { state: 'ok', key: 'server.ok' } : { state: 'fail', key: 'server.notInGuild' });
  // The field above the button is not in use then, so a wrong ID has to be corrected in Supabase.
  if (r.server_id_source === 'secret') rows.push({ state: 'info', key: 'server.fromSecret' });

  if (r.missing_permissions === null) rows.push({ state: 'unknown', key: 'permissions.unknown' });
  else if (r.missing_permissions.length === 0) rows.push({ state: 'ok', key: 'permissions.ok' });
  else rows.push({ state: 'fail', key: 'permissions.fail', params: { list: r.missing_permissions.join(', ') } });

  if (r.role_below === null || r.unusable_roles === null) {
    rows.push({ state: 'unknown', key: 'roles.unknown' });
  } else {
    if (r.roles_checked === 0) rows.push({ state: 'info', key: 'roles.none' });
    if (r.role_below.length > 0) rows.push({ state: 'fail', key: 'roles.below', params: { list: r.role_below.join(', ') } });
    if (r.unusable_roles.length > 0) rows.push({ state: 'fail', key: 'roles.unusable', params: { list: r.unusable_roles.join(', ') } });
    if (r.roles_checked && !r.role_below.length && !r.unusable_roles.length) rows.push({ state: 'ok', key: 'roles.ok' });
    if (!r.member_role_configured) rows.push({ state: 'info', key: 'roles.noMemberRole' });
  }

  rows.push(r.oauth_configured ? { state: 'ok', key: 'oauth.ok' } : { state: 'fail', key: 'oauth.fail' });
  return rows;
}

/** Runs the check. Throws an Error whose message is the function's error code. */
export async function runDiscordCheck(): Promise<DiscordCheckResult> {
  const { data, error } = await supabase.functions.invoke('discord-check', { body: {} });
  if (error) throw new Error((await readFunctionError(error)).code);
  if (!data || typeof data !== 'object' || !('token_ok' in data)) throw new Error('failed');
  return data as DiscordCheckResult;
}
