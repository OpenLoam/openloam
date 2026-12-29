import { supabase } from '@/integrations/supabase/client';

/**
 * Settings that only admin may read (`admin_private_settings`). `admin_settings` is public: anything that
 * visitors should not see belongs here, and in the table's CHECK.
 */
export const PRIVATE_SETTING_KEYS = ['admin_email', 'discord_admin_channel_id'] as const;
export const PRIVATE_SETTINGS_KEY = ['admin-private-settings'] as const;

const isPrivate = (key: string) => (PRIVATE_SETTING_KEYS as readonly string[]).includes(key);
/** Before migration 20261228120000 the table does not exist, and the values are in `admin_settings`. */
const isMissingTable = (error: { code?: string } | null) => error?.code === 'PGRST205' || error?.code === '42P01';

export async function fetchPrivateSettings(): Promise<Record<string, string>> {
  const { data, error } = await supabase.from('admin_private_settings').select('key, value');
  if (error && !isMissingTable(error)) throw error;
  return Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
}

/** Saves each setting in its table. Gives the first error, or null. */
export async function saveAdminSettings(values: Record<string, string>): Promise<{ message: string } | null> {
  const updated_at = new Date().toISOString();
  const rows = Object.entries(values).map(([key, value]) => ({ key, value, updated_at }));
  const secret = rows.filter((r) => isPrivate(r.key));
  let open = rows.filter((r) => !isPrivate(r.key));
  if (secret.length) {
    const { error } = await supabase.from('admin_private_settings').upsert(secret);
    if (error && !isMissingTable(error)) return error;
    if (error) open = rows;
  }
  if (!open.length) return null;
  const { error } = await supabase.from('admin_settings').upsert(open);
  return error;
}
