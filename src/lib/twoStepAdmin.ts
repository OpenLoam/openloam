import { supabase } from '@/integrations/supabase/client';

/** Which roles can or must use two-step login. Only admins read it; the database applies it. */
export const TWO_STEP_LEVELS = {
  admin: ['optional', 'required'],
  instructor: ['off', 'optional', 'required'],
  participant: ['off', 'optional'],
} as const;
export type TwoStepRole = keyof typeof TWO_STEP_LEVELS;
export type TwoStepLevel = 'off' | 'optional' | 'required';
export type TwoStepPolicy = Record<TwoStepRole, TwoStepLevel>;
export const TWO_STEP_ROLES = Object.keys(TWO_STEP_LEVELS) as TwoStepRole[];

export const TWO_STEP_POLICY_KEY = ['two-step-policy'] as const;
export const TWO_STEP_STATUS_KEY = ['two-step-status'] as const;

export interface TwoStepPerson {
  user_id: string; name: string | null; email: string; is_admin: boolean; is_instructor: boolean;
  authenticators: number; last_reset_at: string | null; last_reset_by: string | null;
}

/** Null: the migration has not been run, so there is nothing to choose. */
export async function fetchTwoStepPolicy(): Promise<TwoStepPolicy | null> {
  const { data, error } = await supabase.from('two_step_policy').select('admin, instructor, participant').maybeSingle();
  if (error?.code === 'PGRST205' || error?.code === '42P01') return null;
  if (error) throw error;
  return data as TwoStepPolicy | null;
}

export async function saveTwoStepPolicy(p: TwoStepPolicy): Promise<{ message: string; hint?: string } | null> {
  const { error } = await supabase.rpc('set_two_step_policy', { p_admin: p.admin, p_instructor: p.instructor, p_participant: p.participant });
  return error;
}

export async function fetchTwoStepPeople(): Promise<TwoStepPerson[]> {
  const { data, error } = await supabase.rpc('get_two_step_status');
  if (error) throw error;
  return data as TwoStepPerson[];
}

/** People whose role would require an authenticator they do not have: they must set one up before they can go on. */
export const withoutRequired = (people: TwoStepPerson[], p: TwoStepPolicy): TwoStepPerson[] => people.filter((x) =>
  x.authenticators === 0 && ((x.is_admin && p.admin === 'required') || (x.is_instructor && p.instructor === 'required')));
