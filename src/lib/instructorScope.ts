import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/**
 * The instructor's scope in admin. Hiding in the UI, not access control:
 * RLS and the SECURITY DEFINER functions (my_course_ids, get_my_participants) are the boundary.
 */

/**
 * Course ids the caller is an active instructor for (empty list for a revoked role). The key sits
 * under ['admin-courses'], so that every invalidation of the course list (new course, import,
 * duplication) also refetches the ids and the new course shows immediately.
 */
export const MY_COURSE_IDS_KEY = ['admin-courses', 'my-course-ids'] as const;
export function useMyCourseIds(enabled: boolean) {
  return useQuery({
    queryKey: MY_COURSE_IDS_KEY,
    enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase.rpc('my_course_ids');
      if (error) throw error;
      return data ?? [];
    },
  });
}

export type Participant = {
  user_id: string;
  name: string | null;
  email: string | null;
  enrolled_at: string;
  payment_status: string;
  cohort_id: string | null;
};

/** The participant list for a course (name and email without read access to profiles). */
export async function fetchParticipants(courseId: string): Promise<Participant[]> {
  const { data, error } = await supabase.rpc('get_my_participants', { p_course: courseId });
  if (error) throw error;
  return (data ?? []) as Participant[];
}

export type UserName = { name: string | null; email: string | null };

/**
 * Name and email for a set of users. Admin reads profiles directly. The instructor has
 * no read access there and gets the names via the participant lists for the courses concerned; anyone
 * who is not a participant (e.g. an admin who has commented) is then missing from the map.
 */
export async function fetchUserNames(
  userIds: string[],
  opts: { isAdmin: boolean; courseIds: string[] },
): Promise<Map<string, UserName>> {
  const names = new Map<string, UserName>();
  if (userIds.length === 0) return names;

  if (opts.isAdmin) {
    const { data } = await supabase.from('profiles').select('id, name, email').in('id', userIds);
    (data ?? []).forEach((p) => names.set(p.id, { name: p.name, email: p.email }));
    return names;
  }

  const lists = await Promise.all(
    [...new Set(opts.courseIds)].map((id) => fetchParticipants(id).catch(() => [] as Participant[])),
  );
  const wanted = new Set(userIds);
  lists.flat().forEach((p) => {
    if (wanted.has(p.user_id)) names.set(p.user_id, { name: p.name, email: p.email });
  });
  return names;
}
