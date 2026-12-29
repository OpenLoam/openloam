import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/** Query key; CohortsSection invalidates it when cohorts change. */
export const SELF_PACED_COURSES_KEY = ['cohorts', 'self-paced-courses'] as const;

const EMPTY: ReadonlySet<string> = new Set();

/** Ids of the courses that have at least one self-paced cohort (RLS limits instructors to their own courses). */
export function useSelfPacedCourseIds(): ReadonlySet<string> {
  const { data } = useQuery({
    queryKey: SELF_PACED_COURSES_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.from('cohorts').select('course_id').eq('self_paced', true);
      if (error) throw error;
      return new Set((data ?? []).map(r => r.course_id)) as ReadonlySet<string>;
    },
  });
  return data ?? EMPTY;
}
