import { useQuery } from '@tanstack/react-query';
import { COURSE_PAYERS_QUERY_KEY, fetchCoursePayers, type CoursePayers } from '@/lib/coursePayers';

const NONE: CoursePayers = { available: false, rows: [] };

/** Admin: all paying instructors per course. Off ⇒ no request, nothing available. */
export function useCoursePayers(enabled: boolean): CoursePayers & { isLoading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: COURSE_PAYERS_QUERY_KEY,
    enabled,
    queryFn: fetchCoursePayers,
  });
  return { ...(data ?? NONE), isLoading: enabled && isLoading };
}
