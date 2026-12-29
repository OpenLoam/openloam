import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export const INSTRUCTORS_QUERY_KEY = ['admin-instructors'] as const;

export type InstructorProfile = { id: string; name: string | null; email: string | null };
export type InstructorLink = { course_id: string; user_id: string };

/**
 * Admin: all instructors (profiles.is_instructor) and all links to courses
 * (course_instructors). Only admin can read everything; for others the query is disabled.
 */
export function useInstructors(enabled: boolean) {
  return useQuery({
    queryKey: INSTRUCTORS_QUERY_KEY,
    enabled,
    queryFn: async (): Promise<{ instructors: InstructorProfile[]; links: InstructorLink[] }> => {
      const [{ data: profs, error: pErr }, { data: links, error: lErr }] = await Promise.all([
        supabase.from('profiles').select('id, name, email').eq('is_instructor', true).order('name'),
        supabase.from('course_instructors').select('course_id, user_id'),
      ]);
      if (pErr) throw pErr;
      if (lErr) throw lErr;
      return { instructors: (profs ?? []) as InstructorProfile[], links: (links ?? []) as InstructorLink[] };
    },
  });
}

/** Admin grants or revokes the role (RPC with an admin check in the database). */
export function useSetInstructor() {
  const queryClient = useQueryClient();
  return async (userId: string, value: boolean) => {
    const { error } = await supabase.rpc('set_instructor', { p_user: userId, p_value: value });
    if (error) throw error;
    await queryClient.invalidateQueries({ queryKey: INSTRUCTORS_QUERY_KEY });
  };
}
