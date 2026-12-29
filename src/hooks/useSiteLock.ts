import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  SITE_LOCK_KEY, SITE_LOCK_CACHE_KEY, parseSiteLock, readStorage, writeStorage, type SiteLock,
} from '@/lib/siteLock';

export const SITE_LOCK_QUERY_KEY = ['site-lock'] as const;

/**
 * Reads locked mode from admin_settings (`site_lock`). A shared React Query entry.
 *
 * `cachedEnabled` is the last known mode from localStorage — lets the gate render
 * immediately for ordinary visitors while fresh data is fetched (null = unknown).
 */
export function useSiteLock(): { lock: SiteLock | null; cachedEnabled: boolean | null } {
  const { data } = useQuery({
    queryKey: SITE_LOCK_QUERY_KEY,
    queryFn: async () => {
      const { data } = await supabase
        .from('admin_settings')
        .select('value')
        .eq('key', SITE_LOCK_KEY)
        .maybeSingle();
      return parseSiteLock(data?.value ?? null);
    },
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (data) writeStorage(SITE_LOCK_CACHE_KEY, data.enabled ? '1' : '0');
  }, [data]);

  const cached = readStorage(SITE_LOCK_CACHE_KEY);
  return { lock: data ?? null, cachedEnabled: cached === null ? null : cached === '1' };
}
