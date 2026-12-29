import { supabase } from '@/integrations/supabase/client';

/** A lesson in the public course outline — never content or URLs. */
export type OutlineLesson = {
  id: string;
  module_id: string;
  title: string;
  position: number;
  content_type: string | null;
  has_video: boolean;
  is_free_preview: boolean;
};

/**
 * The course's lesson list for public pages (course page, course listing).
 *
 * RLS on `lessons` only lets through enrolled users, admin and preview
 * lessons, so titles/order for all lessons are fetched via the RPC
 * `get_course_outline` (SECURITY DEFINER, only harmless columns).
 * Sorted by module position → lesson position.
 */
export async function fetchCourseOutline(
  courseId: string,
  opts: { direct?: boolean } = {},
): Promise<OutlineLesson[]> {
  // `direct`: course staff previewing an unpublished course. The RPC only covers published
  // courses, but RLS lets admins and the course's instructors read the lessons directly.
  if (!opts.direct) {
    const { data, error } = await supabase.rpc('get_course_outline' as never, { p_course_id: courseId } as never);
    if (!error) return (data ?? []) as OutlineLesson[];
  }

  // Fallback if the migration 20261024110000 has not been run yet: read the table directly.
  const { data: modules } = await supabase.from('modules').select('id').eq('course_id', courseId);
  const moduleIds = (modules ?? []).map(m => m.id);
  if (moduleIds.length === 0) return [];
  const { data: lessons } = await supabase
    .from('lessons')
    .select('id, module_id, title, position, content_type, video_url, is_free_preview')
    .in('module_id', moduleIds)
    .order('position');
  return (lessons ?? []).map(l => ({
    id: l.id,
    module_id: l.module_id,
    title: l.title,
    position: l.position,
    content_type: l.content_type ?? null,
    has_video: !!l.video_url,
    is_free_preview: !!l.is_free_preview,
  }));
}
