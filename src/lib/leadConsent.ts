/**
 * Newsletter consent state of a campaign lead (double opt-in).
 * `subscribed_to_newsletter` means "the consent applies" and is the only flag the mailers read, so
 * a pending request never receives marketing.
 *
 * - confirmed: the person clicked the confirmation link
 * - legacy: consent that applies but was never confirmed. Normally marked `consent_before_double_optin`
 *   (decision 2026-12-11); an unmarked row can come from the old code running between the migration
 *   and the deploy, and is never shown as confirmed
 * - pending: the box was ticked, the link has not been clicked yet
 * - none: no consent and no request
 */
export type LeadConsentStatus = 'confirmed' | 'legacy' | 'pending' | 'none';

export interface LeadConsentRow {
  subscribed_to_newsletter: boolean;
  newsletter_requested_at: string | null;
  newsletter_confirmed_at: string | null;
  consent_before_double_optin: boolean;
}

export function leadConsentStatus(row: LeadConsentRow): LeadConsentStatus {
  // Only a click on the link makes a consent confirmed, whatever the marking says.
  if (row.subscribed_to_newsletter) return row.newsletter_confirmed_at ? 'confirmed' : 'legacy';
  return row.newsletter_requested_at && !row.newsletter_confirmed_at ? 'pending' : 'none';
}
