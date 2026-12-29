// Consent to immediate delivery / start within the withdrawal period. The server validates it
// (supabase/functions/_shared/withdrawalConsent.ts, keep in sync); this is the browser side.

export type ConsentKind = 'course' | 'bundle' | 'service' | 'event';

/**
 * Private buyers of paid items must consent before paying. Business buyers have no right of withdrawal and
 * are not asked; free items involve no payment.
 */
export function needsWithdrawalConsent(opts: { isCompany: boolean; isFree: boolean }): boolean {
  return !opts.isCompany && !opts.isFree;
}

/** True when the buy button must stay disabled: consent is needed but not yet given. */
export function consentBlocksPurchase(opts: { isCompany: boolean; isFree: boolean; accepted: boolean }): boolean {
  return needsWithdrawalConsent(opts) && !opts.accepted;
}

/** Body fields sent to the checkout functions. Business buyers send nothing. */
export function consentBody(opts: { isCompany: boolean; language: string }): { withdrawalConsent?: true; language: string } {
  return opts.isCompany ? { language: opts.language } : { withdrawalConsent: true, language: opts.language };
}
