import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { COMMENT_ARCHIVE_QUERY_KEY } from '@/lib/blogCommentArchive';

/** Whether the reader can see any comments from the previous blog. Before the answer, or on an error: no. */
export function useHasCommentArchive(enabled: boolean): boolean {
  const { data } = useQuery({
    queryKey: [...COMMENT_ARCHIVE_QUERY_KEY, 'any'],
    enabled,
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const { data: rows, error } = await supabase.from('blog_comment_archive').select('id').limit(1);
      if (error) throw error;
      return rows.length > 0;
    },
  });
  return data === true;
}
