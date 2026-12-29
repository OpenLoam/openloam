import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Static check of the soft-removal migration. The real behavior
// is tested in supabase/tests/ta_bort_deltagare.sql against a local database.
const sql = readFileSync('supabase/migrations/20261128100000_ta_bort_deltagare.sql', 'utf8');

describe('the ta_bort_deltagare migration', () => {
  it('the RPCs are SECURITY DEFINER with search_path, guard and limited grants', () => {
    for (const fn of ['remove_enrollment', 'restore_enrollment']) {
      const body = sql.slice(sql.indexOf(`FUNCTION public.${fn}`));
      expect(body).toMatch(/SECURITY DEFINER\s+SET search_path = public/);
      expect(body).toMatch(/public\.is_admin\(\) OR \(public\.is_instructor\(\) AND public\.owns_course\(p_course\)\)/);
      expect(body).toMatch(/USING ERRCODE = '42501'/);
    }
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.remove_enrollment\(uuid, uuid\), public\.restore_enrollment\(uuid, uuid\)\s+FROM PUBLIC, anon/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.remove_enrollment\(uuid, uuid\), public\.restore_enrollment\(uuid, uuid\)\s+TO authenticated, service_role/);
  });

  it('restore goes only from removed and only to free/paid', () => {
    const restore = sql.slice(sql.indexOf('FUNCTION public.restore_enrollment'));
    expect(restore).toMatch(/payment_status = 'removed'/);
    expect(restore).toMatch(/status_before_removal IN \('free', 'paid'\)/);
  });

  it('self-enrollment cannot set the status', () => {
    expect(sql).toMatch(/payment_status = 'free'/);
    expect(sql).not.toMatch(/FOR UPDATE TO authenticated/);
  });
});
