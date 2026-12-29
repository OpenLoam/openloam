/**
 * Which email service the site uses, as a public signal in `admin_settings.mail_provider`.
 *
 * It only informs the UI. The service is chosen by the edge secret MAIL_PROVIDER, which the browser
 * cannot read. Written by the setup script and in Admin → Connections → Integrations. Not a secret.
 * Keep the list in sync with `getMailProvider()` in `_shared/mail.ts` and MAIL_PROVIDERS in
 * `scripts/setup/install-lib.mjs` (tested).
 */
export const MAIL_PROVIDER_KEY = 'mail_provider';

export const MAIL_PROVIDERS = ['resend', 'brevo'] as const;
export type MailProviderId = (typeof MAIL_PROVIDERS)[number];

/** The same default as the mail layer. */
export const DEFAULT_MAIL_PROVIDER: MailProviderId = 'resend';

/** Brand names, the same in every language. */
export const MAIL_PROVIDER_NAMES: Record<MailProviderId, string> = { resend: 'Resend', brevo: 'Brevo' };

/** Names of the edge secrets each service needs (never values). */
export const MAIL_PROVIDER_ENV: Record<MailProviderId, readonly string[]> = {
  resend: ['RESEND_API_KEY'],
  brevo: ['MAIL_PROVIDER', 'BREVO_API_KEY'],
};

/** Crash-safe: a missing or unknown value ⇒ the default. */
export function parseMailProvider(raw: unknown): MailProviderId {
  const name = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return MAIL_PROVIDERS.find((id) => id === name) ?? DEFAULT_MAIL_PROVIDER;
}
