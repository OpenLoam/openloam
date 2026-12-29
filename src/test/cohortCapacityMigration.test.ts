import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Static check of the cohort capacity migration. The behavior is tested in
// supabase/tests/omgang_kapacitet.sql against a local database.
const sql = readFileSync('supabase/migrations/20261201110000_cohort_capacity.sql', 'utf8');
const baseline = readFileSync('scripts/health/audit-baseline.tsv', 'utf8');

describe('the cohort_capacity migration', () => {
  it('get_cohort_seats is SECURITY DEFINER with search_path and explicit grants', () => {
    const body = sql.slice(sql.indexOf('FUNCTION public.get_cohort_seats'));
    expect(body).toMatch(/SECURITY DEFINER\s+SET search_path = public/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.get_cohort_seats\(uuid\) FROM PUBLIC/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.get_cohort_seats\(uuid\) TO anon, authenticated, service_role/);
    expect(body).toMatch(/payment_status IN \('free', 'paid'\)/);
    expect(body).toMatch(/is_published = true/);
    expect(body).toMatch(/max_participants IS NOT NULL/);
  });

  it('the trigger locks the cohort, refuses with cohort_full and lets through only a paid service_role', () => {
    const body = sql.slice(sql.indexOf('FUNCTION public.enforce_cohort_capacity'));
    expect(body).toMatch(/SECURITY DEFINER\s+SET search_path = public/);
    expect(body).toMatch(/FOR UPDATE/);
    expect(body).toMatch(/HINT = 'cohort_full'/);
    expect(body).toMatch(/NEW\.payment_status = 'paid' AND coalesce\(auth\.role\(\), ''\) = 'service_role'/);
    expect(body).toMatch(/HINT = 'cohort_mismatch'/);
    expect(body).not.toMatch(/NEW\.cohort_id IS NULL/);
    expect(body).toMatch(/_cohort_seats_taken\(NEW\.cohort_id, NEW\.id\)/);
    expect(body).toMatch(/NEW\.seat_reserved_until := NULL/);
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE OF payment_status, cohort_id, seat_reserved_until ON public\.enrollments/);
  });

  it('the counting exists in one place and includes pending with a live reservation', () => {
    const body = sql.slice(sql.indexOf('FUNCTION public._cohort_seats_taken'), sql.indexOf('-- ── 1.'));
    expect(body).toMatch(/payment_status IN \('free', 'paid'\)/);
    expect(body).toMatch(/payment_status = 'pending' AND e\.seat_reserved_until > now\(\)/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\._cohort_seats_taken\(uuid, uuid\) FROM PUBLIC, anon, authenticated/);
    // get_cohort_seats and the trigger count via the helper function, not their own count(*)
    expect(sql.slice(sql.indexOf('FUNCTION public.get_cohort_seats'), sql.indexOf('-- ── 2.'))).toMatch(/_cohort_seats_taken\(ch\.id, \(/);
  });

  it('reserve_cohort_seat locks the cohort and is executable only by service_role', () => {
    const body = sql.slice(sql.indexOf('FUNCTION public.reserve_cohort_seat'));
    expect(body).toMatch(/SECURITY DEFINER\s+SET search_path = public/);
    expect(body).toMatch(/FOR UPDATE/);
    expect(body).toMatch(/HINT = 'cohort_full'/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.reserve_cohort_seat\(uuid, uuid, uuid, text, timestamptz\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.reserve_cohort_seat\(uuid, uuid, uuid, text, timestamptz\) TO service_role/);
  });

  it('reserve_cohort_seat locks the enrollment before the cohort (same order as the webhook)', () => {
    const body = sql.slice(sql.indexOf('FUNCTION public.reserve_cohort_seat'));
    expect(body.indexOf('FROM public.enrollments e WHERE e.user_id = p_user')).toBeLessThan(body.indexOf('FROM public.cohorts ch'));
    expect(body).toMatch(/AND e\.course_id = p_course\s+FOR UPDATE/);
  });

  it('get_cohort_seats subtracts the caller\'s own pending row', () => {
    const body = sql.slice(sql.indexOf('FUNCTION public.get_cohort_seats'), sql.indexOf('-- ── 2.'));
    expect(body).toMatch(/auth\.uid\(\)/);
    expect(body).toMatch(/payment_status = 'pending'/);
  });

  it('sets the schema version last', () => {
    expect(sql.trimEnd()).toMatch(/'20261201110000'\)\s+ON CONFLICT[\s\S]*now\(\);$/);
  });

  it('the RPC is in the health check\'s baseline (check 2, with auth check)', () => {
    // get_cohort_seats reads auth.uid() (the caller's own reservation is not counted), so the audit
    // marks it "has auth check" and it does not end up in check 3 (as in production 2026-12-03).
    expect(baseline).toMatch(/^2 anon runs SECURITY DEFINER\tget_cohort_seats\(uuid\)\thas an auth check$/m);
    expect(baseline).not.toMatch(/^3 authenticated runs SECDEF without a check\tget_cohort_seats\(uuid\)\t/m);
  });
});
