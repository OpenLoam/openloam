import { supabase } from '@/integrations/supabase/client';

/** What the signed-in person may do in this session. The database enforces it; the site only follows it. */
export interface Access {
  isAdmin: boolean;
  isInstructor: boolean;
  /** The account has an authenticator, and the code has not been entered in this session. */
  codeNeeded: boolean;
  /** The role requires an authenticator and the account has none. */
  setupNeeded: boolean;
  /** The role requires an authenticator, so the last one cannot be removed. */
  twoStepRequired: boolean;
  /** Two-step login can be offered: one of the roles may use it, and the database has migration 20270101100000. */
  twoStepAvailable: boolean;
}

export const NO_ACCESS: Access = { isAdmin: false, isInstructor: false, codeNeeded: false, setupNeeded: false, twoStepRequired: false, twoStepAvailable: false };

/** An answer that could not be read gives no rights. */
export async function fetchAccess(userId: string): Promise<Access> {
  const { data, error } = await supabase.rpc('my_access');
  if (!error) {
    const a = data as Record<string, unknown> | null;
    const staff = a?.is_admin === true || a?.is_instructor === true;
    return {
      isAdmin: a?.is_admin === true, isInstructor: a?.is_instructor === true,
      codeNeeded: a?.code_needed === true, setupNeeded: a?.setup_needed === true, twoStepRequired: a?.required === true,
      // Before migration 20270101110000 there is no such answer: admins and instructors may.
      twoStepAvailable: (a?.can_set_up ?? staff) === true,
    };
  }
  if (error.code !== 'PGRST202') return NO_ACCESS;
  // The migration has not been run yet: the roles alone decide, as before.
  const { data: profile } = await supabase.from('profiles').select('is_admin, is_instructor').eq('id', userId).single();
  return { ...NO_ACCESS, isAdmin: profile?.is_admin ?? false, isInstructor: profile?.is_instructor ?? false };
}
