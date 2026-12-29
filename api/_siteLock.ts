// Locked mode (see src/lib/siteLock.ts): admin_settings.site_lock = { v: 1, enabled, ... }.
// Used by /api functions that would otherwise expose content to crawlers/RSS.
import type { SupabaseClient } from '@supabase/supabase-js';

/** Whether the stored value of `site_lock` means locked. Missing or broken ⇒ not locked. */
export function isLockedValue(value: string | null | undefined): boolean {
  try {
    const parsed = value ? JSON.parse(value) : null;
    return parsed?.v === 1 && parsed.enabled === true;
  } catch {
    return false;
  }
}

export async function isSiteLocked(supabase: SupabaseClient): Promise<boolean> {
  const { data } = await supabase
    .from('admin_settings')
    .select('value')
    .eq('key', 'site_lock')
    .maybeSingle();
  return isLockedValue(data?.value);
}
