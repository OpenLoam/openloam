// Withdrawal consent columns (payments/event_signups.withdrawal_consent_*).
// TEMPORARY FALLBACK for the order code/migration: edge functions deploy on push to main, but migration
// 20261216100000 is run separately. Until it is in production the columns are missing and an UPDATE that
// names them fails, which would leave signups unpaid and payment rows pending. The caller then retries the
// same update without the consent columns. Remove once production admin_settings.schema_version >= 20261216100000.

type PgError = { code?: string; message?: string } | null | undefined;

/** Error meaning a withdrawal_consent column does not exist (Postgres 42703 or PostgREST PGRST204/schema cache). */
export function isMissingConsentColumn(err: PgError): boolean {
  if (!err) return false;
  if (!(err.message ?? '').includes('withdrawal_consent')) return false;
  return err.code === '42703' || err.code === 'PGRST204' || /column|schema cache/i.test(err.message ?? '');
}

export type ConsentUpdateResult = { data?: unknown[] | null; error?: PgError };

/**
 * Runs `run(true)` (update including the consent columns); if that fails because the columns are missing,
 * runs `run(false)` (same update without them). Other results are returned unchanged.
 */
export async function withConsentFallback(
  run: (withConsent: boolean) => PromiseLike<ConsentUpdateResult>,
): Promise<ConsentUpdateResult> {
  const first = await run(true);
  if (!isMissingConsentColumn(first?.error)) return first;
  return await run(false);
}
