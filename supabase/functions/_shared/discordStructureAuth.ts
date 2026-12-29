// Shared authorization gate for discord-create-structure and discord-sync-structure.
//
// The course id comes from the call; which modules/lessons are affected is then decided
// solely by the functions themselves via `.eq('course_id', courseId)` / `.eq('module_id', …)`
// on that very course (the client never sends module or lesson ids).
// Admin, or an active instructor linked to the course (is_instructor + course_instructors).
// "Clear Discord link" (×) remains admin-only in the frontend/RLS and is not touched here.
import { requireCourseOwnerOrAdmin } from './authz.ts';

export type CourseDiscordGate =
  | { ok: true; courseId: string }
  | { ok: false; status: 400 | 401 | 403; error: string; code: string };

export async function authorizeCourseDiscord(req: Request): Promise<CourseDiscordGate> {
  let courseId = '';
  try {
    const body = await req.json() as { courseId?: unknown };
    if (typeof body?.courseId === 'string') courseId = body.courseId;
  } catch {
    courseId = '';
  }

  // Authorize first (an empty id gives no for non-admins) so unknown callers learn nothing.
  const auth = await requireCourseOwnerOrAdmin(req, courseId);
  if (!auth.ok) {
    return auth.reason === 'forbidden'
      ? { ok: false, status: 403, error: 'Forbidden', code: 'forbidden' }
      : { ok: false, status: 401, error: 'Unauthorized', code: 'session_expired' };
  }
  if (!courseId) return { ok: false, status: 400, error: 'courseId saknas', code: 'bad_request' };
  return { ok: true, courseId };
}
