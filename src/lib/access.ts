import { supabase } from '@/integrations/supabase/client';

/** What the signed-in person may do in this session. The database enforces it; the site only follows it. */
export interface Access {
  isAdmin: boolean;
  isInstructor: boolean;
  /** The account has an authenticator, and the code has not been entered in this session. */
  codeNeeded: boolean;
  /** The database knows about two-step login (migration 20270101100000), so it can be offered. */
  twoStepAvailable: boolean;
}

export const NO_ACCESS: Access = { isAdmin: false, isInstructor: false, codeNeeded: false, twoStepAvailable: false };

/** An answer that could not be read gives no rights. */
export async function fetchAccess(userId: string): Promise<Access> {
  const { data, error } = await supabase.rpc('my_access');
  if (!error) {
    const a = data as Record<string, unknown> | null;
    return {
      isAdmin: a?.is_admin === true, isInstructor: a?.is_instructor === true,
      codeNeeded: a?.code_needed === true, twoStepAvailable: true,
    };
  }
  if (error.code !== 'PGRST202') return NO_ACCESS;
  // The migration has not been run yet: the roles alone decide, as before.
  const { data: profile } = await supabase.from('profiles').select('is_admin, is_instructor').eq('id', userId).single();
  return { ...NO_ACCESS, isAdmin: profile?.is_admin ?? false, isInstructor: profile?.is_instructor ?? false };
}
