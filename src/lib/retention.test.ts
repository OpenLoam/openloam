import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RETENTION, parseRetention, serializeRetention } from './retention';

describe('parseRetention', () => {
  it('gives the decided defaults for missing or broken values', () => {
    expect(DEFAULT_RETENTION).toEqual({ v: 1, leadsMonths: 24, logsMonths: 12 });
    for (const raw of [null, undefined, '', 'not json', '[]', 'null', '"x"', '{"v":2,"leadsMonths":6}', '{}']) {
      expect(parseRetention(raw)).toEqual(DEFAULT_RETENTION);
    }
  });

  it('reads valid values', () => {
    expect(parseRetention('{"v":1,"leadsMonths":6,"logsMonths":3}')).toEqual({ v: 1, leadsMonths: 6, logsMonths: 3 });
  });

  it('falls back per field for non-integers and non-numbers', () => {
    expect(parseRetention('{"v":1,"leadsMonths":"6","logsMonths":2.5}')).toEqual(DEFAULT_RETENTION);
    expect(parseRetention('{"v":1,"leadsMonths":6}')).toEqual({ v: 1, leadsMonths: 6, logsMonths: 12 });
  });

  it('clamps to 1-120 months', () => {
    expect(parseRetention('{"v":1,"leadsMonths":0,"logsMonths":-4}')).toEqual({ v: 1, leadsMonths: 1, logsMonths: 1 });
    expect(parseRetention('{"v":1,"leadsMonths":999,"logsMonths":121}')).toEqual({ v: 1, leadsMonths: 120, logsMonths: 120 });
  });

  it('serialises round-trip', () => {
    const r = { leadsMonths: 18, logsMonths: 6 };
    expect(parseRetention(serializeRetention(r))).toEqual({ v: 1, ...r });
  });
});

describe('SQL and TypeScript agree', () => {
  const sql = readFileSync(join(__dirname, '../../supabase/migrations/20261217100000_retention_purge.sql'), 'utf8');

  it('uses the same defaults and limits in the migration', () => {
    expect(sql).toContain("_retention_months('leadsMonths', 24)");
    expect(sql).toContain("_retention_months('logsMonths', 12)");
    expect(sql).toContain('least(120::numeric, greatest(1::numeric,');
  });
});
