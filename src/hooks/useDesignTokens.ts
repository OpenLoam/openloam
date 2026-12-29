import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { parseDesignTokens, type DesignTokens } from '@/lib/designTokens';

/**
 * Reads the design tokens from admin_settings (the keys `design_tokens` + legacy
 * `primary_color`) and returns the parsed model.
 *
 * A single React Query entry (`['design-tokens']`, staleTime Infinity) is shared by
 * all consumers — no extra network traffic per component. Until the data
 * has arrived defaults are returned; `isLoaded` says whether fresh data has been fetched.
 * `isSettled` is also true after an error or while offline, so that nobody waits for ever.
 */
export function useDesignTokens(): { tokens: DesignTokens; isLoaded: boolean; isSettled: boolean } {
  const { data, isSuccess, isError, isPaused } = useQuery({
    queryKey: ['design-tokens'],
    queryFn: async () => {
      const { data } = await supabase
        .from('admin_settings')
        .select('key, value')
        .in('key', ['design_tokens', 'primary_color']);
      const map: Record<string, string> = {};
      (data ?? []).forEach((r) => { map[r.key] = r.value; });
      return map;
    },
    staleTime: Infinity,
  });

  const tokens = useMemo(
    () => parseDesignTokens(data?.['design_tokens'] ?? null, data?.['primary_color'] ?? null),
    [data],
  );

  return { tokens, isLoaded: isSuccess, isSettled: isSuccess || isError || isPaused };
}
