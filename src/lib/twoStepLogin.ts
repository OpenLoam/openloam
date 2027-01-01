import type { AuthError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';

/** Supabase Auth allows ten per account. */
export const MAX_AUTHENTICATORS = 10;
export const CODE_LENGTH = 6;

export interface Authenticator { id: string; name: string; createdAt: string }
export interface NewAuthenticator { id: string; qrCode: string; secret: string }

/** Codes are often shown, and pasted, as "123 456". */
export const cleanCode = (value: string) => value.replace(/\D/g, '').slice(0, CODE_LENGTH);

/** The text for a failed call, in the namespace `login`. */
export function twoStepErrorKey(error: Pick<AuthError, 'code' | 'status'>): string {
  if (error.status === 429) return 'login:twoStep.errorTooMany';
  if (error.code === 'mfa_verification_failed') return 'login:twoStep.errorWrongCode';
  if (error.code === 'mfa_challenge_expired') return 'login:twoStep.errorExpired';
  if (error.code === 'mfa_factor_name_conflict') return 'login:twoStep.errorNameTaken';
  if (error.code === 'mfa_totp_enroll_not_enabled' || error.code === 'mfa_totp_verify_not_enabled') return 'login:twoStep.errorOff';
  return 'login:twoStep.errorGeneral';
}

/** The account's authenticators that are in use, oldest first. */
export async function fetchAuthenticators(): Promise<Authenticator[]> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  return data.totp
    .map((f) => ({ id: f.id, name: f.friendly_name ?? '', createdAt: f.created_at }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Starts a setup. It counts for nothing until `confirmCode` has been called with a code from the app. */
export async function startAuthenticator(name: string, issuer: string): Promise<NewAuthenticator> {
  // Setups that were left halfway are in the way: they hold on to their name.
  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) throw listError;
  for (const factor of factors.all.filter((f) => f.factor_type === 'totp' && f.status === 'unverified')) {
    await supabase.auth.mfa.unenroll({ factorId: factor.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: name, issuer });
  if (error) throw error;
  return { id: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Confirms the session with a code. On success supabase-js gives the session its new token. */
export async function confirmCode(factorId: string, code: string): Promise<void> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) throw error;
}

export async function removeAuthenticator(factorId: string): Promise<void> {
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) throw error;
  // The level of the session is worked out again. Failing here changes nothing: it happens at the next refresh.
  await supabase.auth.refreshSession();
}
