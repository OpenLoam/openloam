import { useAuth } from '@/hooks/useAuth';
import { useHasInstructorPages } from '@/hooks/useHasInstructorPages';
import { useTeamMode } from '@/hooks/useTeamMode';

/**
 * Whether Admin shows the tab Instructor pages: to instructors, and to admins in team mode. Also while any
 * page is shown to visitors, since team mode does not turn pages off and an admin must be able to take one down.
 */
export function useInstructorPagesTabVisible(): boolean {
  const { isAdmin, isInstructor } = useAuth();
  const { enabled: teamMode } = useTeamMode();
  const anyShown = useHasInstructorPages(isAdmin && !isInstructor && !teamMode);
  return isInstructor || teamMode || anyShown;
}
