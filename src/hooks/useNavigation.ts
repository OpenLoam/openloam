import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { DEFAULT_NAVIGATION, NAVIGATION_KEY, parseNavigation, type Navigation } from '@/lib/navigation';

export const NAVIGATION_QUERY_KEY = ['navigation'] as const;

/**
 * Reads the main menu from admin_settings (`navigation`). A shared React
 * Query entry. Until the data has arrived (or on error) the default menu applies.
 * `isLoaded` is true only after a successful read; the editor does not save until
 * then, so that a read error never overwrites a saved menu. `isSettled` is also true after an
 * error or while offline, so that nobody waits for ever.
 */
export function useNavigation(): { navigation: Navigation; isLoaded: boolean; isSettled: boolean } {
  const { data, isSuccess, isError, isPaused } = useQuery({
    queryKey: NAVIGATION_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings')
        .select('value')
        .eq('key', NAVIGATION_KEY)
        .maybeSingle();
      if (error) throw error;
      return parseNavigation(data?.value ?? null);
    },
    staleTime: 5 * 60 * 1000,
  });
  return { navigation: data ?? DEFAULT_NAVIGATION, isLoaded: isSuccess, isSettled: isSuccess || isError || isPaused };
}
