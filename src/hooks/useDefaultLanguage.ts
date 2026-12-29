import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { DEFAULT_LANGUAGE_KEY, parseDefaultLanguage } from '@/lib/defaultLanguage';
import { FALLBACK_LANGUAGE, type AppLanguage } from '@/lib/languages';

export const DEFAULT_LANGUAGE_QUERY_KEY = ['default-language'] as const;

/** The installation's default language from admin_settings (one shared query). Before the data has arrived or on error: English.
 * `isSettled` is also true after an error, so that nothing waits for ever. */
export function useDefaultLanguage(): { defaultLanguage: AppLanguage; isLoaded: boolean; isSettled: boolean } {
  const { data, isSuccess, isError } = useQuery({
    queryKey: DEFAULT_LANGUAGE_QUERY_KEY,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings').select('value').eq('key', DEFAULT_LANGUAGE_KEY).maybeSingle();
      if (error) throw error;
      return parseDefaultLanguage(data?.value ?? null);
    },
  });
  return { defaultLanguage: data ?? FALLBACK_LANGUAGE, isLoaded: isSuccess, isSettled: isSuccess || isError };
}
