import { supabase } from '@/integrations/supabase/client';

/** The columns isPurchasedSignup() needs. */
export const PURCHASE_COLUMNS = 'payment_status, amount_paid_cents, stripe_session_id, withdrawal_consent_at' as const;

/**
 * Does the sign-up belong to a purchase? Then it is kept, since it is the only record of what the payment was for.
 * Only used to not offer the removal: the rule itself is in the database (trigger function
 * keep_purchased_signup, migration 20261229110000), which also looks at the payment.
 */
export function isPurchasedSignup(s: {
  payment_status: string | null;
  amount_paid_cents: number | null;
  stripe_session_id?: string | null;
  withdrawal_consent_at?: string | null;
}): boolean {
  return s.payment_status === 'refunded'
    || (s.amount_paid_cents ?? 0) > 0
    || !!s.withdrawal_consent_at
    || (!!s.stripe_session_id && s.payment_status !== 'pending');
}

/** `open_payment`: a checkout for it is not finished.
 * `not_removed`: no row was deleted, because it is already gone or because RLS hides it (which gives no error). */
export type RemoveSignupResult = 'removed' | 'purchased' | 'open_payment' | 'not_removed' | 'error';

export async function removeEventSignup(
  match: { id: string } | { event_id: string; event_date: string; user_id: string },
): Promise<RemoveSignupResult> {
  try {
    const { data, error } = await supabase.from('event_signups').delete().match(match).select('id');
    if (error) {
      if (error.hint === 'signup_purchased') return 'purchased';
      if (error.hint === 'signup_open_payment') return 'open_payment';
      console.error('Remove signup error:', error);
      return 'error';
    }
    return data?.length ? 'removed' : 'not_removed';
  } catch (e) {
    console.error('Remove signup error:', e);
    return 'error';
  }
}
