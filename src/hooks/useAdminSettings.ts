import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/** All `admin_settings` as key → value (shared query `['admin-settings']`). */
export function useAdminSettings(enabled = true) {
  return useQuery({
    queryKey: ['admin-settings'],
    enabled,
    queryFn: async () => {
      const { data } = await supabase.from('admin_settings').select('key, value');
      const map: Record<string, string> = {};
      (data ?? []).forEach((r) => { map[r.key] = r.value; });
      return map;
    },
    staleTime: 60 * 1000,
  });
}
