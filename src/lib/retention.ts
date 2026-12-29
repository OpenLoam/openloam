/**
 * Data retention periods (GDPR art. 5.1 e). Stored as JSON in `admin_settings.retention`
 * (`v: 1`). The table is publicly readable, so nothing sensitive belongs here.
 *
 * The purge itself runs in the database (`purge_expired_data()`, called daily by the edge function
 * `retention-purge`). That function reads the same setting with the same defaults and limits:
 * keep `_retention_months()` in supabase/migrations/20261217100000_retention_purge.sql in sync with
 * this parser.
 */
export const RETENTION_KEY = 'retention';

export type Retention = {
  v: 1;
  /** Leads without activity are deleted after this many months. */
  leadsMonths: number;
  /** Mail and reminder logs are deleted after this many months. */
  logsMonths: number;
};

export const RETENTION_MIN_MONTHS = 1;
export const RETENTION_MAX_MONTHS = 120;

export const DEFAULT_RETENTION: Retention = { v: 1, leadsMonths: 24, logsMonths: 12 };

function months(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return fallback;
  return Math.min(RETENTION_MAX_MONTHS, Math.max(RETENTION_MIN_MONTHS, value));
}

/** Crash-safe: missing, broken or unknown version => defaults. Per field: non-integer => default, otherwise clamped to 1-120. */
export function parseRetention(raw: string | null | undefined): Retention {
  if (!raw) return DEFAULT_RETENTION;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || p.v !== 1) return DEFAULT_RETENTION;
    return {
      v: 1,
      leadsMonths: months(p.leadsMonths, DEFAULT_RETENTION.leadsMonths),
      logsMonths: months(p.logsMonths, DEFAULT_RETENTION.logsMonths),
    };
  } catch {
    return DEFAULT_RETENTION;
  }
}

export function serializeRetention(r: Pick<Retention, 'leadsMonths' | 'logsMonths'>): string {
  return JSON.stringify({
    v: 1,
    leadsMonths: months(r.leadsMonths, DEFAULT_RETENTION.leadsMonths),
    logsMonths: months(r.logsMonths, DEFAULT_RETENTION.logsMonths),
  });
}
