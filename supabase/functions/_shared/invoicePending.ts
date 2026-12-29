// Card purchase of a course when an invoice enrollment already exists. `reserve_cohort_seat` then denies with hint
// 'not_reservable' (which also applies to 'paid'/'removed'), which previously became a generic 500 error.
// Checkout checks the enrollment's status before the reservation (the row is already fetched) and responds with its own error code.

export const INVOICE_PENDING_ERROR = 'invoice_pending';

/** An invoice enrollment that remains ('invoiced') must not be overwritten by a card purchase. */
export function isInvoicePending(paymentStatus: string | null | undefined): boolean {
  return paymentStatus === 'invoiced';
}

export function invoicePending(corsHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: INVOICE_PENDING_ERROR }), {
    status: 409,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
