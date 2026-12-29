import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PURCHASE_MAX_YEARS, PURCHASE_MIN_YEARS, PURCHASE_RETENTION_KEY, PURCHASE_RETENTION_OFF,
  dueCount, keptCount, parsePurchaseRetention, serializePurchaseRetention,
} from './purchaseRetention';

describe('parsePurchaseRetention', () => {
  it('is off when the value is missing, broken or has too few years', () => {
    for (const raw of [null, '', 'true', '7', 'null', '[]', '{"v":1', '{"v":1,"enabled":true}', '{"v":1,"enabled":true,"years":"7"}',
      '{"v":1,"enabled":true,"years":6}', '{"v":1,"enabled":true,"years":7.5}', '{"v":1,"enabled":true,"years":51}',
      '{"v":2,"enabled":true,"years":7}', '{"v":1,"enabled":"true","years":7}']) {
      expect(parsePurchaseRetention(raw), String(raw)).toEqual(PURCHASE_RETENTION_OFF);
    }
  });
  it('reads what it writes, also when off', () => {
    for (const value of [{ enabled: true, years: 7 }, { enabled: false, years: 10 }]) {
      expect(parsePurchaseRetention(serializePurchaseRetention(value))).toEqual(value);
    }
    expect(() => serializePurchaseRetention({ enabled: true, years: 6 })).toThrow();
  });
});

it('the database has the same key and limits', () => {
  const sql = readFileSync(join(__dirname, '../../supabase/migrations/20261226140000_purge_purchase_records.sql'), 'utf8');
  expect(sql).toContain(`WHERE key = '${PURCHASE_RETENTION_KEY}'`);
  expect(sql.match(/BETWEEN \d+ AND \d+/g)).toEqual(Array(2).fill(`BETWEEN ${PURCHASE_MIN_YEARS} AND ${PURCHASE_MAX_YEARS}`));
  // The migration must not switch the deletion on.
  expect(sql).not.toMatch(/VALUES \('purchase_retention'/);
});

it('counts what is deleted or cleared, and what is kept', () => {
  const row = (action: string, row_count: number) => ({ kind: 'payments', action, row_count, oldest: null, newest: null });
  const rows = [row('delete', 3), row('clear', 2), row('keep', 4)];
  expect(dueCount(rows)).toBe(5);
  expect(keptCount(rows)).toBe(4);
});
