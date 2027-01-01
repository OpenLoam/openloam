// Shared authorization check for edge functions.
//
// A single shared check (like `paymentsAllowed`): the functions no longer copy
// the `profiles.is_admin` check. The helpers do NOT throw on denied access but return a
// result, so each function chooses its own HTTP status and error body (they differ
// and are part of the API towards the frontend).
//
//   const auth = await requireAdmin(req);
//   if (!auth.ok) return auth.reason === 'forbidden' ? json({ error: 'Forbidden' }, 403) : json({ error: 'Unauthorized' }, 401);
//
// Calls go directly to Supabase REST/Auth with `fetch` (no dependencies, easy to mock):
//  * the token is verified against /auth/v1/user with the caller's own JWT,
//  * the rights come from the database function my_access(), called with the caller's JWT, so they follow the
//    same rule as RLS: an account with an authenticator has no admin or instructor rights until the session
//    is confirmed with a code. Before migration 20270101100000 the roles are read from profiles instead.
// Env is read at call time, not at top level. Missing SUPABASE_URL/keys throw an error
// (just as createClient did), so the function's own try/catch gives 500.
//
// Instructor status requires BOTH an active `profiles.is_instructor` and a row in `course_instructors`
// for that very course. The role alone is never enough, and a revoked role (is_instructor = false)
// gives no even if the link row remains (like is_instructor() in the database).

import { ACTIVE_ENROLLMENT_STATUSES_IN } from './enrollmentStatus.ts';

export type AuthzFailure =
  | { ok: false; reason: 'no_token' }        // Authorization header missing or not "Bearer …"
  | { ok: false; reason: 'invalid_session' } // token invalid/expired
  | { ok: false; reason: 'forbidden' };      // logged in but lacks permission

export interface AuthzSuccess {
  ok: true;
  userId: string;
  email: string | null;
  isAdmin: boolean;
  /** Active instructor role (profiles.is_instructor). Admin can have false here and still be ok. */
  isInstructor: boolean;
}

export type AuthzResult = AuthzSuccess | AuthzFailure;

interface Env { url: string; anonKey: string; serviceKey: string }

function readEnv(): Env {
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anonKey || !serviceKey) throw new Error('authz: SUPABASE_URL/SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY saknas');
  return { url: url.replace(/\/$/, ''), anonKey, serviceKey };
}

function serviceHeaders(env: Env): HeadersInit {
  return { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, Accept: 'application/json' };
}

/** GET against PostgREST with service role. Error (network, 4xx/5xx) ⇒ null, so the check fails closed. */
async function restRows(env: Env, path: string): Promise<Record<string, unknown>[] | null> {
  try {
    const res = await fetch(`${env.url}/rest/v1/${path}`, { headers: serviceHeaders(env) });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

interface Roles { isAdmin: boolean; isInstructor: boolean }
const NO_ROLES: Roles = { isAdmin: false, isInstructor: false };

/** The caller's rights in this session. Any error ⇒ none. */
async function readRoles(env: Env, authHeader: string, userId: string): Promise<Roles> {
  try {
    const res = await fetch(`${env.url}/rest/v1/rpc/my_access`, {
      method: 'POST',
      headers: { apikey: env.anonKey, Authorization: authHeader, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
    });
    if (res.ok) {
      const access = await res.json();
      return { isAdmin: access?.is_admin === true, isInstructor: access?.is_instructor === true };
    }
    await res.body?.cancel();
    if (res.status !== 404) return NO_ROLES;
  } catch {
    return NO_ROLES;
  }
  // 404 = the function does not exist yet (the migration has not been run).
  const profile = (await restRows(env, `profiles?id=eq.${encodeURIComponent(userId)}&select=is_admin,is_instructor`))?.[0];
  return { isAdmin: profile?.is_admin === true, isInstructor: profile?.is_instructor === true };
}

/** Verifies the JWT and reads the roles. Common base for both checks. */
async function authenticateCaller(req: Request, env: Env): Promise<AuthzResult> {
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return { ok: false, reason: 'no_token' };

  let user: { id?: string; email?: string } | null = null;
  try {
    const res = await fetch(`${env.url}/auth/v1/user`, {
      headers: { apikey: env.anonKey, Authorization: authHeader },
    });
    if (res.ok) user = await res.json();
  } catch {
    user = null;
  }
  if (!user?.id) return { ok: false, reason: 'invalid_session' };

  return { ok: true, userId: user.id, email: user.email ?? null, ...(await readRoles(env, authHeader, user.id)) };
}

/** Admin only. `forbidden` also when the profile could not be read (fails closed when uncertain). */
export async function requireAdmin(req: Request): Promise<AuthzResult> {
  const env = readEnv();
  const who = await authenticateCaller(req, env);
  if (!who.ok) return who;
  return who.isAdmin ? who : { ok: false, reason: 'forbidden' };
}

/**
 * Any logged-in user. For functions where the caller only acts on their own rows
 * (e.g. the instructor's fees): the data is scoped by the caller's id, not by a role.
 */
export async function requireUser(req: Request): Promise<AuthzResult> {
  return authenticateCaller(req, readEnv());
}

/** Admin, or an active instructor linked to this very course. */
export async function requireCourseOwnerOrAdmin(req: Request, courseId: string): Promise<AuthzResult> {
  const env = readEnv();
  const who = await authenticateCaller(req, env);
  if (!who.ok) return who;
  if (who.isAdmin) return who;
  if (!who.isInstructor || !courseId) return { ok: false, reason: 'forbidden' };

  const rows = await restRows(
    env,
    `course_instructors?course_id=eq.${encodeURIComponent(courseId)}&user_id=eq.${encodeURIComponent(who.userId)}&select=course_id&limit=1`,
  );
  return rows && rows.length > 0 ? who : { ok: false, reason: 'forbidden' };
}

/**
 * Admin, the course's instructor or a participant with a paid/free enrollment in the course
 * (`ACTIVE_ENROLLMENT_STATUSES`: free, paid, invoiced — same rule as lesson RLS). Used where a logged-in
 * user acts on a course for themselves (e.g. the Discord module role).
 */
export async function requireCourseMember(req: Request, courseId: string): Promise<AuthzResult> {
  const env = readEnv();
  const who = await authenticateCaller(req, env);
  if (!who.ok) return who;
  if (who.isAdmin) return who;
  if (!courseId) return { ok: false, reason: 'forbidden' };

  const cid = encodeURIComponent(courseId);
  const uid = encodeURIComponent(who.userId);
  if (who.isInstructor) {
    const links = await restRows(env, `course_instructors?course_id=eq.${cid}&user_id=eq.${uid}&select=course_id&limit=1`);
    if (links && links.length > 0) return who;
  }
  const enr = await restRows(
    env,
    `enrollments?course_id=eq.${cid}&user_id=eq.${uid}&payment_status=${ACTIVE_ENROLLMENT_STATUSES_IN}&select=id&limit=1`,
  );
  return enr && enr.length > 0 ? who : { ok: false, reason: 'forbidden' };
}
