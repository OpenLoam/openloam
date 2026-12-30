import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { MenuPages } from '@/lib/navigation';

const NONE: MenuPages = {};

/**
 * Which of the site's own pages in the menu visitors can open. Nothing is fetched when the menu has none.
 * A page counts as published when it is so in any language, since the others fall back to that one.
 */
export function useMenuPages(slugs: readonly string[]): { pages: MenuPages; isLoaded: boolean; isSettled: boolean } {
  const { data, isSuccess, isError, isPaused } = useQuery({
    // Starts like the pages' own key, so that saving a page in admin also updates the menu.
    queryKey: ['block-page', 'in-menu', slugs],
    enabled: slugs.length > 0,
    queryFn: async (): Promise<MenuPages> => {
      // The status is asked for too, since an admin can also read drafts.
      const { data: rows, error } = await supabase.from('pages').select('slug').in('slug', [...slugs]).eq('status', 'published');
      if (error) throw error;
      const published = new Set((rows ?? []).map((r) => r.slug));
      return Object.fromEntries(slugs.map((slug) => [slug, published.has(slug)]));
    },
    staleTime: 5 * 60 * 1000,
  });
  return { pages: data ?? NONE, isLoaded: isSuccess, isSettled: slugs.length === 0 || isSuccess || isError || isPaused };
}
