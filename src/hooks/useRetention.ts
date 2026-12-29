import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { DEFAULT_RETENTION, RETENTION_KEY, parseRetention, type Retention } from '@/lib/retention';

export const RETENTION_QUERY_KEY = ['retention'] as const;

/** Retention periods from admin_settings (one shared query). Before data arrives or on error: defaults. */
export function useRetention(): { retention: Retention; isLoaded: boolean } {
  const { data, isSuccess } = useQuery({
    queryKey: RETENTION_QUERY_KEY,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings').select('value').eq('key', RETENTION_KEY).maybeSingle();
      if (error) throw error;
      return parseRetention(data?.value ?? null);
    },
  });
  return { retention: data ?? DEFAULT_RETENTION, isLoaded: isSuccess };
}
