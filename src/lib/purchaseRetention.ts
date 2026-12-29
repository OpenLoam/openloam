/**
 * Deletion of old purchase records. Stored as JSON in `admin_settings.purchase_retention` (`v: 1`).
 * Off unless the value is exactly right: missing, broken, another version or a number of years outside the
 * limits means that nothing is deleted. The nightly purge reads the same value in the database: keep
 * `_purchase_retention_years()` in supabase/migrations/20261226140000_purge_purchase_records.sql in sync.
 */
export const PURCHASE_RETENTION_KEY = 'purchase_retention';

/** The Swedish Accounting Act: 7 years after the end of the calendar year. Fewer is never accepted. */
export const PURCHASE_MIN_YEARS = 7;
export const PURCHASE_MAX_YEARS = 50;

export type PurchaseRetention = { enabled: boolean; years: number };
export const PURCHASE_RETENTION_OFF: PurchaseRetention = { enabled: false, years: PURCHASE_MIN_YEARS };

export function validPurchaseYears(years: unknown): years is number {
  return typeof years === 'number' && Number.isInteger(years) && years >= PURCHASE_MIN_YEARS && years <= PURCHASE_MAX_YEARS;
}

export function parsePurchaseRetention(raw: string | null | undefined): PurchaseRetention {
  if (!raw) return PURCHASE_RETENTION_OFF;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || p.v !== 1 || !validPurchaseYears(p.years)) return PURCHASE_RETENTION_OFF;
    return { enabled: p.enabled === true, years: p.years };
  } catch {
    return PURCHASE_RETENTION_OFF;
  }
}

/** Throws on a number of years that the database would refuse. */
export function serializePurchaseRetention({ enabled, years }: PurchaseRetention): string {
  if (!validPurchaseYears(years)) throw new Error('Invalid number of years');
  return JSON.stringify({ v: 1, enabled, years });
}

/** A row from `preview_purchase_purge()`. */
export type PurchaseCount = { kind: string; action: string; row_count: number; oldest: string | null; newest: string | null };

const sum = (rows: PurchaseCount[], actions: string[]) =>
  rows.filter((r) => actions.includes(r.action)).reduce((n, r) => n + r.row_count, 0);
/** Records that a run would delete or clear. */
export const dueCount = (rows: PurchaseCount[]) => sum(rows, ['delete', 'clear']);
/** Records past the limit that are kept because they are not finished. */
export const keptCount = (rows: PurchaseCount[]) => sum(rows, ['keep']);
