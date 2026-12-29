import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACT_CHECK_AFTER, hasContractMarker, hasDestructiveDrop, violatesContractRule } from '@/lib/migrationContract';
import { parseDesignTokens, DEFAULT_TOKENS } from '@/lib/designTokens';

const DIR = join(__dirname, '../../supabase/migrations');
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

// The health check compares admin_settings.schema_version with the latest migration's
// timestamp (scripts/health/checks.mjs). That works only if every migration sets
// its own version, e.g. last in the file:
//
//   INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261201100000')
//   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
describe('migrationer', () => {
  it('have the name YYYYMMDDHHMMSS_description.sql and unique timestamps', () => {
    const versions = files.map((f) => {
      expect(f).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
      return f.slice(0, 14);
    });
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('the first migration is the base schema', () => {
    expect(files[0]).toMatch(/_init\.sql$/);
  });

  it.each(files)('%s sets schema_version to its own timestamp', (f) => {
    const sql = readFileSync(join(DIR, f), 'utf8');
    const m = [...sql.matchAll(/'schema_version'\s*,\s*'(\d{14})'/g)].map((x) => x[1]);
    expect(m).toEqual([f.slice(0, 14)]);
  });
});

describe('expand/contract', () => {
  it('catches DROP COLUMN/DROP TABLE without a marker', () => {
    expect(violatesContractRule('ALTER TABLE t DROP COLUMN a;')).toBe(true);
    expect(violatesContractRule('drop table if exists public.t;')).toBe(true);
    expect(violatesContractRule('-- contract:\nDROP TABLE t;')).toBe(true); // marker without a reason
  });

  it('lets marked and harmless migrations through', () => {
    expect(violatesContractRule('-- contract: ersatt av b sedan 0.2.0\nALTER TABLE t DROP COLUMN a;')).toBe(false);
    expect(violatesContractRule('ALTER TABLE t ADD COLUMN a int;')).toBe(false);
    expect(hasDestructiveDrop('-- DROP COLUMN i kommentar\nSELECT 1;')).toBe(false);
    expect(hasContractMarker('SELECT 1;')).toBe(false);
  });

  it.each(files.filter((f) => f.slice(0, 14) > CONTRACT_CHECK_AFTER))(
    '%s does not drop columns/tables without "-- contract:"',
    (f) => {
      const sql = readFileSync(join(DIR, f), 'utf8');
      expect(violatesContractRule(sql)).toBe(false);
    },
  );
});

describe('seed', () => {
  const seed = readFileSync(join(__dirname, '../../supabase/seed.sql'), 'utf8');

  it('the themes are valid design tokens (not the fallback values)', () => {
    const json = /\('design_tokens',\s*'([^']+)'\)/.exec(seed)?.[1];
    expect(json).toBeTruthy();
    const tokens = parseDesignTokens(json!);
    expect(tokens.preset).toBe('ljus-luftig');
    expect(tokens.colors.primary).not.toBe(DEFAULT_TOKENS.colors.primary);
  });

  it('example content is in English, like the default language', () => {
    expect(seed).not.toMatch(/[åäöÅÄÖ]/);
    expect(seed).toMatch(/'getting-started',/);
    expect(seed).toMatch(/'example', 'en', 'published'/);
  });

  it('does not overwrite existing rows', () => {
    const inserts = seed.match(/INSERT INTO/g)?.length ?? 0;
    const guarded = seed.match(/ON CONFLICT \([a-z_]+\) DO NOTHING/g)?.length ?? 0;
    expect(guarded).toBe(inserts);
  });
});
