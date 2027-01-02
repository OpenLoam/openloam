/**
 * Error answers from the edge functions. New functions answer `{ error: '<code>' }`. Older ones answer
 * `{ error: '<Swedish text>', code: '<code>' }`: the text stays for tabs opened before the code existed.
 * Codes mapped here have a translation. src/test/functionErrorCodes.test.ts keeps the list and the functions in step.
 */
export const FUNCTION_ERROR_KEYS: Record<string, string> = {
  // General
  unauthorized: 'common:functionErrors.session_expired',
  session_expired: 'common:functionErrors.session_expired',
  forbidden: 'common:functionErrors.forbidden',
  two_step_own_reset: 'common:functionErrors.two_step_own_reset',
  two_step_nothing: 'common:functionErrors.two_step_nothing',
  login_code_needed: 'common:functionErrors.login_code_needed',
  bad_request: 'common:functionErrors.bad_request',
  internal_error: 'common:functionErrors.internal_error',
  integration_not_configured: 'common:integrationNotConfigured',
  // Purchases
  payments_disabled: 'common:functionErrors.payments_disabled',
  platform_unavailable: 'common:paymentsTemporarilyUnavailable',
  account_mismatch: 'common:paymentsTemporarilyUnavailable',
  stripe_error: 'common:paymentsTemporarilyUnavailable',
  consent_required: 'common:withdrawalConsent.required',
  amount_too_small: 'kurssida:amountTooSmallError',
  invalid_customer_type: 'common:functionErrors.bad_request',
  invalid_price: 'common:functionErrors.invalid_price',
  order_failed: 'common:functionErrors.order_failed',
  coupon_invalid: 'common:functionErrors.coupon_invalid',
  coupon_private_only: 'common:functionErrors.coupon_private_only',
  coupon_company_only: 'common:functionErrors.coupon_company_only',
  coupon_wrong_course: 'common:functionErrors.coupon_wrong_course',
  coupon_wrong_service: 'common:functionErrors.coupon_wrong_service',
  coupon_wrong_purchase_type: 'common:functionErrors.coupon_wrong_purchase_type',
  coupon_min_amount: 'common:functionErrors.coupon_min_amount',
  coupon_limit_reached: 'common:functionErrors.coupon_limit_reached',
  coupon_check_failed: 'common:functionErrors.coupon_check_failed',
  course_not_found: 'common:functionErrors.course_not_found',
  course_not_published: 'common:functionErrors.course_not_published',
  course_is_free: 'common:functionErrors.course_is_free',
  already_enrolled: 'common:functionErrors.already_enrolled',
  enrollment_removed: 'common:functionErrors.enrollment_removed',
  invoice_pending: 'kurssida:invoicePendingError',
  invalid_cohort: 'common:functionErrors.invalid_cohort',
  cohort_closed: 'common:functionErrors.cohort_closed',
  cohort_full: 'kurssida:cohortFullError',
  seat_reservation_failed: 'common:functionErrors.seat_reservation_failed',
  service_not_found: 'common:functionErrors.service_not_found',
  service_not_published: 'common:functionErrors.service_not_published',
  already_purchased: 'common:functionErrors.already_purchased',
  // Events
  event_not_found: 'common:functionErrors.event_not_found',
  event_not_published: 'common:functionErrors.event_not_published',
  event_not_paid: 'common:functionErrors.event_not_paid',
  already_signed_up: 'common:functionErrors.already_signed_up',
  event_full: 'gemenskap:errors.full',
  event_date_invalid: 'common:functionErrors.event_date_invalid',
  event_ended: 'gemenskap:errors.ended',
  signup_failed: 'common:functionErrors.signup_failed',
  // Campaigns
  campaign_not_found: 'common:functionErrors.campaign_not_found',
  campaign_not_active: 'common:functionErrors.campaign_not_active',
  campaign_no_freebie: 'common:functionErrors.campaign_no_freebie',
  invalid_email: 'common:functionErrors.invalid_email',
  captcha_failed: 'kampanj:public.freebie.errorCaptcha',
  rate_limited: 'kampanj:public.freebie.errorRateLimited',
  // Unsubscribing and the account
  mandatory_category: 'common:functionErrors.mandatory_category',
  invalid_category: 'common:functionErrors.invalid_category',
  update_failed: 'common:functionErrors.update_failed',
  delete_failed: 'common:functionErrors.delete_failed',
  token_not_found: 'common:functionErrors.token_not_found',
  account_deletion_failed: 'profil:deleteErrorFailed',
  // Admin only (the `admin` namespace is loaded with admin)
  payment_account_not_connected: 'admin:payments.refundErrorAccountNotConnected',
  payment_not_found: 'admin:functionErrors.payment_not_found',
  refund_incomplete: 'admin:functionErrors.refund_incomplete',
  already_refunded: 'admin:functionErrors.already_refunded',
  payment_not_completed: 'admin:functionErrors.payment_not_completed',
  missing_payment_intent: 'admin:functionErrors.missing_payment_intent',
  discord_not_created: 'admin:functionErrors.discord_not_created',
  discord_already_created: 'admin:functionErrors.discord_already_created',
  discord_category_failed: 'admin:functionErrors.discord_category_failed',
  course_has_no_modules: 'admin:functionErrors.course_has_no_modules',
  invalid_from_email: 'admin:functionErrors.invalid_from_email',
  no_recipients: 'admin:functionErrors.no_recipients',
  all_opted_out: 'admin:functionErrors.all_opted_out',
};

type ErrorBody = { error?: unknown; code?: unknown } | null | undefined;

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * The text to show for a function's error body: the translated code when it is known, otherwise the
 * function's own text (an older function, or a code newer than this page). Null when there is only an unknown
 * code or nothing: the caller shows its general message.
 * `detail` (admin): an unexpected error also shows the technical text, e.g. Stripe's own explanation.
 */
export function functionErrorText(t: (key: string) => string, body: unknown, { detail = false } = {}): string | null {
  const { error, code } = ((body && typeof body === 'object' ? body : {}) as NonNullable<ErrorBody>);
  const known = [text(code), text(error)].find((c) => Object.keys(FUNCTION_ERROR_KEYS).includes(c));
  if (known) {
    const message = t(FUNCTION_ERROR_KEYS[known]);
    return detail && known === 'internal_error' && text(error) && error !== known ? `${message} (${error})` : message;
  }
  return text(error) && !/^[a-z0-9_]+$/.test(text(error)) ? text(error) : null;
}

/** The answer from `validate_coupon`. The code and the amount are missing until migration 20261229100000 has run. */
export type CouponRefusal = { error_message: string | null; error_code?: string | null; min_amount_cents?: number | null };

/** Why a coupon was refused, in the visitor's language; without a known code the database's own text. */
export function couponRefusalText(
  t: (...args: [key: string] | [key: string, options: { amount: string }]) => string,
  refusal: CouponRefusal,
  formatAmount: (cents: number) => string,
): string {
  const { error_message: error, error_code: code, min_amount_cents: min } = refusal;
  if (code === 'coupon_min_amount' && min != null) {
    return t('common:functionErrors.coupon_min_amount_value', { amount: formatAmount(min) });
  }
  return functionErrorText(t, { error, code }) ?? t('common:functionErrors.coupon_invalid');
}

/**
 * Error code from a failed `supabase.functions.invoke`: FunctionsHttpError carries the response in
 * `context`. `payload` is the whole body (for functionErrorText). Otherwise `fallback`.
 */
export async function readFunctionError(error: unknown, fallback = 'failed'): Promise<{ code: string; payload: Record<string, unknown> }> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === 'function') {
    try {
      const payload = await ctx.json();
      if (payload && typeof payload === 'object') {
        const { error: message, code } = payload as NonNullable<ErrorBody>;
        // A `code` without `error` is not ours (the gateway answers `{ code, message }`).
        return { code: text(message) ? text(code) || text(message) : fallback, payload: payload as Record<string, unknown> };
      }
    } catch { /* not JSON */ }
  }
  return { code: fallback, payload: {} };
}
