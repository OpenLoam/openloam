import { supabase } from '@/integrations/supabase/client';
import { parseDesignTokens, type DesignTokens } from '@/lib/designTokens';

/** Fetches the most recently saved theme directly from the database (bypassing the React Query cache). `null` on error. */
export async function fetchLatestDesignTokens(): Promise<DesignTokens | null> {
  const { data, error } = await supabase
    .from('admin_settings')
    .select('key, value')
    .in('key', ['design_tokens', 'primary_color']);
  if (error) return null;
  const map: Record<string, string> = {};
  (data ?? []).forEach((r) => { map[r.key] = r.value; });
  return parseDesignTokens(map['design_tokens'] ?? null, map['primary_color'] ?? null);
}
