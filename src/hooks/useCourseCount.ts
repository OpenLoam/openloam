import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/** Number of courses (for the "done" marker). The key sits under `admin-courses` so that course changes refetch it. */
export function useCourseCount(enabled: boolean) {
  return useQuery({
    queryKey: ['admin-courses', 'setup-guide-count'],
    enabled,
    queryFn: async () => {
      const { count, error } = await supabase.from('courses').select('id', { count: 'exact', head: true });
      if (error) throw error;
      return count ?? 0;
    },
  });
}
