/** Error code from create-checkout-session when an invoice enrolment is already pending. */
export const INVOICE_PENDING_ERROR = 'invoice_pending';

export function isInvoicePendingError(body: unknown): boolean {
  return typeof body === 'object' && body !== null && (body as { error?: unknown }).error === INVOICE_PENDING_ERROR;
}

/**
 * Errors from the platform mode in checkout and refund (Stripe Connect stage 5). `platform_unavailable`
 * = the platform does not respond (503), `account_mismatch` = the platform and the site disagree about the account (409),
 * `stripe_error` = Stripe rejected the call via the platform (502). `order_failed` = the purchase could not be
 * saved, so no payment link was given (500, all three checkouts); the buyer gets the same message.
 */
export const PLATFORM_CHECKOUT_ERRORS = ['platform_unavailable', 'account_mismatch', 'stripe_error', 'order_failed'] as const;

export function isPlatformCheckoutError(body: unknown): boolean {
  const code = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof code === 'string' && (PLATFORM_CHECKOUT_ERRORS as readonly string[]).includes(code);
}

/** Admin text (key under `payments.` in admin.json) for a refund error from create-refund, otherwise null. */
export function refundErrorKey(code: string | undefined | null): string | null {
  switch (code) {
    case 'payment_account_not_connected': return 'payments.refundErrorAccountNotConnected';
    case 'platform_unavailable':
    case 'account_mismatch': return 'payments.refundErrorPlatformUnavailable';
    case 'stripe_error': return 'payments.refundErrorStripe';
    default: return null;
  }
}
