import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/**
 * All `site_content` rows for one built-in page and language, as a key → value map. Used for
 * page text that belongs to the installation rather than to the code, e.g. the contact
 * page's meta description. A missing row or a failed query gives an empty map, so callers fall
 * back to their neutral defaults.
 */
export function usePageContent(page: string, lang: string) {
  return useQuery({
    queryKey: ['site-content', page, lang],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('site_content')
        .select('key, value')
        .eq('page', page)
        .eq('lang', lang);
      if (error) return {} as Record<string, string>;
      const map: Record<string, string> = {};
      (data ?? []).forEach((r) => { map[r.key] = r.value; });
      return map;
    },
    staleTime: 5 * 60 * 1000,
  });
}
