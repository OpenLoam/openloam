// Shared authentication for Vercel serverless endpoints under /api.
//
// Verifies the signed-in user's Supabase JWT (sent as
// "Authorization: Bearer <access_token>") with a user-scoped anon client.
// is_admin and discord_user_id are read through the same client: the RLS policy
// "Användare ser sin egen profil" lets the user read their own row,
// so no service role key needs to be exposed in the Vercel environment.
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

  return {
    userId: user.id,
    email: user.email ?? null,
    isAdmin: !!profile?.is_admin,
    isInstructor: !!profile?.is_instructor,
    discordUserId: (profile?.discord_user_id as string | null) ?? null,
  };
}
