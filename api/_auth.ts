// Shared authentication for Vercel serverless endpoints under /api.
//
// Verifies the signed-in user's Supabase JWT (sent as
// "Authorization: Bearer <access_token>") with a user-scoped anon client.
// discord_user_id is read through the same client: the RLS policy
// "Användare ser sin egen profil" lets the user read their own row,
// so no service role key needs to be exposed in the Vercel environment.
//
// The rights come from my_access(), which follows the same rule as RLS: an account with an authenticator has
// none until the session is confirmed with a code. Before migration 20270101100000 the roles are read from
// the profile instead.
//
// isInstructor = active instructor role (profiles.is_instructor). It grants NO access here: no
// /api endpoint is open to instructors, so endpoints must
// keep checking isAdmin. The flag exists for future endpoints, which must then also
// check the link in course_instructors for the course in question.
import { createClient } from '@supabase/supabase-js';
import type { VercelRequest } from './_http.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';

export interface AuthContext {
  userId: string;
  email: string | null;
  isAdmin: boolean;
  isInstructor: boolean;
  discordUserId: string | null;
}

function bearerToken(req: VercelRequest): string | null {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

/**
 * Returns the authentication context for the caller, or null if the token is missing
 * or invalid. Called by endpoints that need to know who the user is.
 */
export async function authenticate(req: VercelRequest): Promise<AuthContext | null> {
  const token = bearerToken(req);
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) return null;

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;

  const { data: profile } = await supabase
    .from('profiles')
    .select('is_admin, is_instructor, discord_user_id')
    .eq('id', user.id)
    .maybeSingle();

  const { data: access, error: accessError } = await supabase.rpc('my_access');
  const roles = accessError?.code === 'PGRST202' ? profile : accessError ? null : access;

  return {
    userId: user.id,
    email: user.email ?? null,
    isAdmin: roles?.is_admin === true,
    isInstructor: roles?.is_instructor === true,
    discordUserId: (profile?.discord_user_id as string | null) ?? null,
  };
}
