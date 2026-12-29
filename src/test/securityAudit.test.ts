import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Check 13 in supabase/security_audit.sql flags SECURITY DEFINER functions with a
// uuid parameter ending in user_id/admin_id/uid. This test catches the same pattern
// already in the migrations, so that a new such function is not discovered only by the night's
// health check: it must be reviewed and be listed in audit-baseline.tsv.
const ROOT = join(__dirname, '../..');
const MIG = join(ROOT, 'supabase/migrations');
const baseline = readFileSync(join(ROOT, 'scripts/health/audit-baseline.tsv'), 'utf8');
const audit = readFileSync(join(ROOT, 'supabase/security_audit.sql'), 'utf8');

function secdefWithIdParam(): string[] {
  const found = new Set<string>();
  for (const f of readdirSync(MIG).filter((x) => x.endsWith('.sql'))) {
    const sql = readFileSync(join(MIG, f), 'utf8');
    const re = /CREATE (?:OR REPLACE )?FUNCTION\s+"?(?:public"?\.)?"?(\w+)"?\s*\(([\s\S]*?)\)\s*(?:RETURNS[\s\S]*?)?(?:LANGUAGE|AS|SECURITY|SET|STABLE|VOLATILE)\b([\s\S]*?)(?:\$\$|\$[a-z_]+\$)/gi;
    for (const m of sql.matchAll(re)) {
      const [, name, args] = m;
      if (!/SECURITY DEFINER/i.test(m[0])) continue;
      // Only IN parameters of type uuid whose name ends in user_id/admin_id/uid
      const hit = args
        .split(/,(?![^(]*\))/)
        .map((a) => a.trim())
        .filter((a) => !/^OUT\s/i.test(a))
        .some((a) => /^"?\w*(user_id|admin_id|uid)"?\s+"?uuid"?\b/i.test(a));
      if (hit) found.add(name);
    }
  }
  return [...found].sort();
}

describe('security audit: check 13 (id parameter)', () => {
  it('the script always fails on a table without RLS: it looks for the name the query gives that check', () => {
    const script = readFileSync(join(ROOT, 'scripts/health/security-audit.sh'), 'utf8');
    const prefix = /critical=\$\(grep '\^([^']+)'/.exec(script)?.[1];
    expect(prefix).toBeTruthy();
    const names = [...audit.matchAll(/^SELECT '(\d+ [^']+)'/gm)].map((m) => m[1]);
    expect(names.filter((n) => n.startsWith(prefix!))).toEqual(['1 CRITICAL: RLS off']);
    // Every row in the baseline must come from a check that exists, or it approves nothing.
    for (const row of baseline.trim().split('\n')) expect(names).toContain(row.split('\t')[0]);
  });

  it('exists in security_audit.sql', () => {
    expect(audit).toContain("'13 SECDEF with an id parameter'");
  });

  it('every SECURITY DEFINER function with an id parameter is approved in the baseline', () => {
    const names = secdefWithIdParam();
    expect(names).toEqual(['delete_user', 'get_all_reflections_for_admin', 'get_reflections_for_lesson']);
    for (const n of names) {
      expect(baseline).toMatch(new RegExp(`^13 SECDEF with an id parameter\\t${n}\\(`, 'm'));
    }
  });
});
