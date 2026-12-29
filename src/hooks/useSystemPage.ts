import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import type { SystemPageKey } from '@/lib/blocks/systemPages';

export type SystemPageRow = {
  id: string;
  slug: string;
  lang: string;
  status: string;
  title: string;
  seo_title: string | null;
  seo_description: string | null;
  og_image_url: string | null;
  blocks: unknown;
  system_key: string | null;
};

/** Shared query for all system pages (one fetch per visit, not one per page). */
export const SYSTEM_PAGES_QUERY_KEY = 'system-pages';

/**
 * The system page's block version in the visitor's language, or `null` ⇒ the page shows
 * its built-in look. RLS only lets published rows through; admin also gets
 * drafts (shown with a marker, works as a preview).
 *
 * If the column `system_key` is missing (the migration has not been run) the response is an error,
 * and then the built-in pages are shown as before.
 */
export function useSystemPage(key: SystemPageKey): { page: SystemPageRow | null; isLoading: boolean } {
  const { language } = useLanguage();
  const { isAdmin, loading: authLoading } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: [SYSTEM_PAGES_QUERY_KEY, isAdmin ? 'admin' : 'public'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pages')
        .select('id, slug, lang, status, title, seo_title, seo_description, og_image_url, blocks, system_key')
        .not('system_key', 'is', null);
      if (error) {
        console.warn('Could not read the system pages, showing the built-in pages:', error.message);
        return [] as SystemPageRow[];
      }
      return (data ?? []) as SystemPageRow[];
    },
    staleTime: 5 * 60 * 1000,
    enabled: !authLoading,
  });
  const page = data?.find((r) => r.system_key === key && r.lang === language) ?? null;
  return { page, isLoading: authLoading || isLoading };
}
