// The coupon's id for the usage counter.
// TEMPORARY FALLBACK: validate_coupon returns the coupon's id (migration 20261205120000). Until that
// migration is in production the id is missing from the response, and the row is then looked up by code. The fallback can be removed
// (and the functions can require the id) when production's admin_settings.schema_version is at least 20261205120000.

type Query = {
  select: (cols: string) => Query;
  ilike: (col: string, pattern: string) => Query;
  is: (col: string, v: null) => Query;
  limit: (n: number) => PromiseLike<{ data: { id: string }[] | null; error: unknown }>;
};
export type CouponDb = { from: (table: string) => unknown };

/** Escapes `\`, `%` and `_` so the code is matched as text in ilike (same case rule as validate_coupon). */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}

/** The id from the validation response if there is one, otherwise exactly one active row with the code; zero or several ⇒ null. */
export async function resolveCouponId(
  supabase: CouponDb,
  code: string,
  outcomeCouponId: string | null | undefined,
): Promise<string | null> {
  if (outcomeCouponId) return outcomeCouponId;
  const { data, error } = await (supabase.from('coupons') as Query)
    .select('id')
    .ilike('code', escapeLike(code))
    .is('deleted_at', null)
    .limit(2);
  if (error || !data || data.length !== 1) return null;
  return data[0].id;
}
