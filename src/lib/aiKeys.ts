import { siteConfig } from '@/config/site';
import { supabase } from '@/integrations/supabase/client';
import { isMissingColumnError } from '@/lib/emailHistory';

/**
 * The keys an admin's own AI assistant signs in with over MCP. One key covers every area, with a level
 * per area; the edge function site-mcp and the database enforce them. The table is still called design_mcp_keys and
 * is missing in the generated types until they are regenerated, hence the local types and the untyped client.
 */
export const AI_KEYS_QUERY = ['ai-keys'] as const;
export const MAX_KEY_NAME = 60;
export const DEFAULT_KEY_DAYS = 90;
export const MAX_KEY_DAYS = 365;

/**
 * The levels that exist, the lowest first. Same as the CHECKs in migrations 20261225150000 and 20261226110000: a new level needs a
 * migration and tools in supabase/functions/site-mcp.
 */
export const AREA_LEVELS = {
  courses: ['none', 'read'],
  blog: ['none', 'read', 'draft'],
  pages: ['none', 'read', 'draft'],
  design: ['none', 'read', 'draft'],
} as const;
export type AiArea = keyof typeof AREA_LEVELS;
export type AiLevel = 'none' | 'read' | 'draft';
export const AI_AREAS = Object.keys(AREA_LEVELS) as AiArea[];

export interface AiKeyAccess { levels: Record<AiArea, AiLevel>; readUnpublished: boolean }
export const NO_ACCESS: AiKeyAccess = { levels: { courses: 'none', blog: 'none', pages: 'none', design: 'none' }, readUnpublished: false };
export const hasAccess = (a: AiKeyAccess) => AI_AREAS.some((area) => a.levels[area] !== 'none');

export interface AiKey extends AiKeyAccess { id: string; name: string; expiresAt: string; lastUsedAt: string | null }

/** An unknown level is shown as no access. */
const levelOf = (area: AiArea, v: unknown): AiLevel => (AREA_LEVELS[area] as readonly unknown[]).includes(v) ? (v as AiLevel) : 'none';
export function parseAiKey(row: Record<string, unknown>): AiKey {
  return {
    id: String(row.id), name: String(row.name), expiresAt: String(row.expires_at), lastUsedAt: (row.last_used_at as string | null) ?? null,
    levels: Object.fromEntries(AI_AREAS.map((a) => [a, levelOf(a, row[`${a}_level`])])) as Record<AiArea, AiLevel>,
    readUnpublished: row.read_unpublished === true,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** `yyyy-mm-dd` in the admin's own time zone, for a date field. */
export function dateInDays(days: number, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** The key works through the whole of the chosen day. */
export const endOfDay = (date: string) => new Date(`${date}T23:59:59`).toISOString();

type Result<T> = PromiseLike<{ data: T | null; error: { message: string; code?: string; hint?: string } | null }>;
const client = supabase as unknown as {
  from(t: string): {
    select(c: string): { order(c: string, o: { ascending: boolean }): Result<Record<string, unknown>[]> };
    delete(): { eq(c: string, v: string): Result<null> };
  };
  rpc(fn: string, args: Record<string, unknown>): Result<string>;
};
/** `hint` is the database's own code for the problem, or `db_outdated` when the migration has not run. */
async function run<T>(q: Result<T>): Promise<T | null> {
  const { data, error } = await q;
  if (error) {
    // 23514: a level that the database does not know yet (drafts, migration 20261226110000).
    const outdated = isMissingColumnError(error) || error.code === 'PGRST202' || error.code === '23514';
    throw Object.assign(new Error(error.message), { hint: outdated ? 'db_outdated' : error.hint });
  }
  return data;
}
const accessArgs = ({ levels, readUnpublished }: AiKeyAccess) => ({
  ...Object.fromEntries(AI_AREAS.map((a) => [`p_${a}`, levels[a]])), p_read_unpublished: readUnpublished,
});

export const siteMcpUrl = () => `${siteConfig.supabase.url}/functions/v1/site-mcp`;

const selectKeys = async (columns: string) =>
  (await run(client.from('design_mcp_keys').select(columns).order('created_at', { ascending: false }))) ?? [];
/** `outdated`: migration 20261225150000 has not run. Every key is then a design key and can only be removed. */
export async function fetchAiKeys(): Promise<{ keys: AiKey[]; outdated: boolean }> {
  const old = 'id, name, expires_at, last_used_at';
  try {
    const rows = await selectKeys(`${old}, read_unpublished, ${AI_AREAS.map((a) => `${a}_level`).join(', ')}`);
    return { keys: rows.map(parseAiKey), outdated: false };
  } catch (e) {
    if ((e as { hint?: string }).hint !== 'db_outdated') throw e;
    return { keys: (await selectKeys(old)).map((r) => parseAiKey({ ...r, design_level: 'draft' })), outdated: true };
  }
}
/** Returns the key. It cannot be read again. */
export async function createAiKey(name: string, expiryDate: string, access: AiKeyAccess): Promise<string> {
  const key = await run(client.rpc('create_mcp_key', { p_name: name, p_expires_at: endOfDay(expiryDate), ...accessArgs(access) }));
  if (!key) throw new Error('No key was returned');
  return key;
}
export const updateAiKey = (id: string, access: AiKeyAccess) => run(client.rpc('update_mcp_key', { p_key: id, ...accessArgs(access) }));
export const deleteAiKey = (id: string) => run(client.from('design_mcp_keys').delete().eq('id', id));
