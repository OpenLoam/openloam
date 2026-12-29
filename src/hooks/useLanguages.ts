import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  LANGUAGES_KEY, parseEnabledLanguages, readCachedEnabledLanguages, type AppLanguage,
} from '@/lib/languages';

export const LANGUAGES_QUERY_KEY = ['languages'] as const;

/**
 * The languages the site offers (one shared query). Before the data has arrived or on error: the cached list.
 * `isSettled` is also true after an error, so that the language choice never waits for ever.
 */
export function useLanguages(): { enabled: AppLanguage[]; isLoaded: boolean; isSettled: boolean } {
  const { data, isSuccess, isError } = useQuery({
    queryKey: LANGUAGES_QUERY_KEY,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings').select('value').eq('key', LANGUAGES_KEY).maybeSingle();
      if (error) throw error;
      return parseEnabledLanguages(data?.value ?? null);
    },
  });
  return { enabled: data ?? readCachedEnabledLanguages(), isLoaded: isSuccess, isSettled: isSuccess || isError };
}
