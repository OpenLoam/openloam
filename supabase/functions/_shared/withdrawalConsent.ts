// Consent to immediate delivery and acknowledgement of the lost right of withdrawal.
//
// Private buyers of digital content (courses), services (coaching) and paid events must, before paying,
// explicitly ask for delivery/start within the 14-day withdrawal period. Business buyers have no right of
// withdrawal, so they are never asked (and never required).
//
// The consent is collected ON THE SITE (a required checkbox next to the buy button), sent along to the
// checkout function, validated here on the server and stored in the Stripe session `metadata`. We do NOT use
// Stripe's `consent_collection.terms_of_service`: it makes Stripe refuse the session when the account has no
// terms URL set in the Dashboard, which would break checkout for every installation that has not set one.
// The same information is also shown in Stripe through `custom_text.submit` (needs no Dashboard setting).
//
// The checkout functions are only reached when `paymentsAllowed()` is true, so nothing here needs to check that.

import { siteUrlFor } from './sitePaths.ts';

export type ConsentKind = 'course' | 'bundle' | 'service' | 'event';
export type ConsentLang = 'sv' | 'en';

/** Bump when the consent wording changes in a way that matters legally; stored with every consent. */
export const CONSENT_VERSION = 'v1';

/** Metadata keys written to the Stripe session (and read back by stripe-webhook for the receipt). */
export const CONSENT_META = {
  at: 'withdrawal_consent_at',
  version: 'withdrawal_consent_version',
  kind: 'withdrawal_consent_kind',
  lang: 'withdrawal_consent_lang',
} as const;

/** Error code in the 400 response when a private buyer has not given consent. */
export const CONSENT_REQUIRED_ERROR = 'consent_required';

/** Stripe's limit for `custom_text.*.message`. */
export const STRIPE_CUSTOM_TEXT_MAX = 1200;

export interface WithdrawalConsent {
  at: string;
  version: string;
  kind: ConsentKind;
  lang: ConsentLang;
}

/** The texts are in Swedish and English: a buyer in any other language gets English. Nothing said ⇒ Swedish, as before. */
export function parseConsentLang(value: unknown): ConsentLang {
  return typeof value !== 'string' || !value || value === 'sv' ? 'sv' : 'en';
}

export type ConsentCheck =
  | { ok: true; consent: WithdrawalConsent | null }
  | { ok: false };

/**
 * Validates the consent sent by the browser. Business buyers ⇒ `consent: null` (no right of withdrawal, nothing
 * recorded). Private buyers need `withdrawalConsent === true` exactly; anything else is refused.
 */
export function checkWithdrawalConsent(input: {
  isCompany: boolean;
  withdrawalConsent: unknown;
  language: unknown;
  kind: ConsentKind;
  now?: Date;
}): ConsentCheck {
  if (input.isCompany) return { ok: true, consent: null };
  if (input.withdrawalConsent !== true) return { ok: false };
  return {
    ok: true,
    consent: {
      at: (input.now ?? new Date()).toISOString(),
      version: CONSENT_VERSION,
      kind: input.kind,
      lang: parseConsentLang(input.language),
    },
  };
}

export function consentMetadata(consent: WithdrawalConsent | null): Record<string, string> {
  if (!consent) return {};
  return {
    [CONSENT_META.at]: consent.at,
    [CONSENT_META.version]: consent.version,
    [CONSENT_META.kind]: consent.kind,
    [CONSENT_META.lang]: consent.lang,
  };
}

/** Reads a consent back from session metadata; null when absent or malformed. */
export function consentFromMetadata(metadata: Record<string, string> | null | undefined): WithdrawalConsent | null {
  const at = metadata?.[CONSENT_META.at];
  const kind = metadata?.[CONSENT_META.kind];
  if (!at || Number.isNaN(Date.parse(at))) return null;
  if (kind !== 'course' && kind !== 'bundle' && kind !== 'service' && kind !== 'event') return null;
  return {
    at,
    version: metadata?.[CONSENT_META.version] ?? '',
    kind,
    lang: parseConsentLang(metadata?.[CONSENT_META.lang]),
  };
}

/**
 * Columns written to `payments` / `event_signups` when a paid session is fulfilled, so the seller can
 * prove the consent from its own database. Empty for business buyers (no consent in the metadata), malformed
 * metadata and purchases that ended up at 0 kr (`amount_total` not above zero): no consent is needed then.
 */
export function consentColumns(
  metadata: Record<string, string> | null | undefined,
  amountTotal: number | null | undefined,
): { withdrawal_consent_at?: string; withdrawal_consent_version?: string } {
  if (typeof amountTotal !== 'number' || !(amountTotal > 0)) return {};
  const consent = consentFromMetadata(metadata);
  if (!consent) return {};
  return {
    withdrawal_consent_at: new Date(consent.at).toISOString(),
    withdrawal_consent_version: consent.version,
  };
}

/** The terms page. */
export function termsUrl(siteUrl: string, lang: ConsentLang): string {
  return siteUrlFor(siteUrl, 'terms', lang);
}

const TEXT = {
  sv: {
    digital: 'Jag begär att kursen görs tillgänglig direkt och förstår att jag då förlorar min ångerrätt när kursinnehållet har gjorts tillgängligt.',
    service: 'Jag begär att tjänsten påbörjas inom ångerfristen på 14 dagar. Ångrar jag mig efter att tjänsten påbörjats betalar jag för det som hunnit utföras, och har tjänsten utförts helt förlorar jag ångerrätten.',
    event: 'Jag begär att träffen genomförs inom ångerfristen på 14 dagar. Ångrar jag mig efter att träffen påbörjats betalar jag för det som hunnit utföras, och har träffen genomförts förlorar jag ångerrätten.',
    terms: 'Se köpvillkoren',
    receipt: {
      digital: 'Du har begärt att kursen görs tillgänglig direkt och bekräftat att din ångerrätt därmed upphör när kursinnehållet har gjorts tillgängligt.',
      service: 'Du har uttryckligen begärt att tjänsten påbörjas inom ångerfristen. Ångrar du dig efter att tjänsten påbörjats betalar du för det som hunnit utföras, och har tjänsten utförts helt har du ingen ångerrätt.',
      event: 'Du har uttryckligen begärt att träffen genomförs inom ångerfristen. Ångrar du dig efter att träffen påbörjats betalar du för det som hunnit utföras, och har träffen genomförts har du ingen ångerrätt.',
      saved: (date: string) => `Samtycket gavs ${date} och sparas tillsammans med ditt köp. Det här mejlet är din bekräftelse på ångerrättsinformationen.`,
    },
  },
  en: {
    digital: 'I ask for the course to be made available immediately and understand that I lose my right of withdrawal once the course content has been made available.',
    service: 'I ask for the service to start within the 14-day withdrawal period. If I withdraw after it has started I will pay for what has been performed, and if the service has been fully performed I lose the right of withdrawal.',
    event: 'I ask for the event to take place within the 14-day withdrawal period. If I withdraw after it has started I will pay for what has been performed, and once the event has taken place I lose the right of withdrawal.',
    terms: 'See the terms of purchase',
    receipt: {
      digital: 'You asked for the course to be made available immediately and confirmed that your right of withdrawal ends once the course content has been made available.',
      service: 'You expressly asked for the service to start within the withdrawal period. If you withdraw after it has started you pay for what has been performed, and if the service has been fully performed you have no right of withdrawal.',
      event: 'You expressly asked for the event to take place within the withdrawal period. If you withdraw after it has started you pay for what has been performed, and once the event has taken place you have no right of withdrawal.',
      saved: (date: string) => `The consent was given on ${date} and is stored with your purchase. This email is your confirmation of the withdrawal information.`,
    },
  },
} as const;

function parts(kind: ConsentKind): Array<'digital' | 'service' | 'event'> {
  if (kind === 'bundle') return ['digital', 'service'];
  return [kind === 'course' ? 'digital' : kind];
}

/** Plain text shown under Stripe's pay button (`custom_text.submit.message`), with a markdown link to the terms. */
export function stripeSubmitMessage(kind: ConsentKind, lang: ConsentLang, siteUrl: string): string {
  const t = TEXT[lang];
  const body = parts(kind).map((p) => t[p]).join(' ');
  return `${body} [${t.terms}](${termsUrl(siteUrl, lang)})`;
}

/**
 * Adds consent metadata and the Stripe text to session params. Returns the params unchanged for business
 * buyers (consent null). Existing metadata and custom_text are kept.
 */
export function applyWithdrawalConsent<P extends {
  metadata?: Record<string, string> | null;
  custom_text?: { submit?: { message: string } } & Record<string, unknown>;
}>(params: P, consent: WithdrawalConsent | null, siteUrl: string): P & {
  metadata: Record<string, string>;
  custom_text: { submit: { message: string } };
} {
  if (!consent) return params as P & { metadata: Record<string, string>; custom_text: { submit: { message: string } } };
  return {
    ...params,
    metadata: { ...(params.metadata ?? {}), ...consentMetadata(consent) },
    custom_text: {
      ...(params.custom_text ?? {}),
      submit: { message: stripeSubmitMessage(consent.kind, consent.lang, siteUrl) },
    },
  };
}

/**
 * Plain-text receipt paragraph confirming the consent, in the mail's language. Null when the session carries
 * no consent. Not HTML: escape before interpolating.
 */
export function receiptNotice(consent: WithdrawalConsent | null, lang: ConsentLang): string | null {
  if (!consent) return null;
  const t = TEXT[lang].receipt;
  const date = new Date(consent.at).toISOString().slice(0, 10);
  return `${parts(consent.kind).map((p) => t[p]).join(' ')} ${t.saved(date)}`;
}

/**
 * Inserts the (escaped) notice as a paragraph into a finished confirmation mail: before the footer if its
 * marker is found, else before `</body>`, else at the end. Never throws.
 */
export function insertReceiptNotice(html: string, notice: string, escape: (s: string) => string): string {
  const block = `<div style="padding:0 40px 24px"><p style="margin:0;font-size:13px;line-height:1.7;color:#374151;border-top:1px solid #c8ddd2;padding-top:16px">${escape(notice)}</p></div>`;
  const footer = html.indexOf('<div style="padding:20px 40px 32px;border-top');
  if (footer >= 0) return html.slice(0, footer) + block + html.slice(footer);
  const body = html.lastIndexOf('</body>');
  if (body >= 0) return html.slice(0, body) + block + html.slice(body);
  return html + block;
}
