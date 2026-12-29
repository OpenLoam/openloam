// The coupon's id on the purchase (payments/service_purchases/enrollment_invoices.coupon_id).
// TEMPORARY FALLBACK for the code/migration ordering: edge functions are deployed on push to main, but
// migration 20261207120000 is run separately. Until it is in production the column is missing, and an insert
// or select that mentions it fails. The helpers then retry without the column so that purchase, refund
// and release continue as before (release by code). The fallback can be removed when production's
// admin_settings.schema_version is at least 20261207120000.

type PgError = { code?: string; message?: string } | null | undefined;

/** Errors that mean the coupon_id column does not exist (Postgres 42703 or PostgREST PGRST204/schema cache). */
export function isMissingCouponIdColumn(err: PgError): boolean {
  if (!err) return false;
  if (!(err.message ?? '').includes('coupon_id')) return false;
  return err.code === '42703' || err.code === 'PGRST204' || /column|schema cache/i.test(err.message ?? '');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InsertDb = { from: (table: string) => any };

/**
 * Inserts a row with `coupon_id`. If the column is missing the same row is tried without it. Other errors are returned
 * unchanged, so the caller handles them as before.
 */
export async function insertWithCouponId(
  db: InsertDb,
  table: string,
  row: Record<string, unknown>,
): Promise<{ error: PgError }> {
  const first = await db.from(table).insert(row);
  if (!isMissingCouponIdColumn(first?.error)) return { error: first?.error ?? null };
  const { coupon_id: _drop, ...rest } = row;
  void _drop;
  const second = await db.from(table).insert(rest);
  return { error: second?.error ?? null };
}
