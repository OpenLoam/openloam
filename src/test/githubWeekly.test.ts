import { describe, expect, it } from 'vitest';
import {
  COLUMNS,
  buildRow,
  countExternal,
  isoWeek,
  sumTraffic,
  upsertCsv,
  windowDays,
} from '../../scripts/metrics/github-weekly-lib.mjs';

const d = (s: string) => new Date(`${s}T12:00:00Z`);

describe('isoWeek', () => {
  it('follows ISO-8601 around year boundaries', () => {
    expect(isoWeek(d('2026-12-08'))).toBe('2026-W50');
    expect(isoWeek(d('2026-01-01'))).toBe('2026-W01');
    expect(isoWeek(d('2027-01-01'))).toBe('2026-W53');
    expect(isoWeek(d('2024-12-30'))).toBe('2025-W01');
  });
});

describe('windowDays', () => {
  it('gives the seven full days before today', () => {
    const days = windowDays(d('2026-12-08'));
    expect(days).toHaveLength(7);
    expect(days[0]).toBe('2026-12-01');
    expect(days[6]).toBe('2026-12-07');
  });
});

describe('sumTraffic', () => {
  it('sums only days in the window', () => {
    const days = windowDays(d('2026-12-08'));
    const series = [
      { timestamp: '2026-11-30T00:00:00Z', count: 99, uniques: 99 },
      { timestamp: '2026-12-01T00:00:00Z', count: 3, uniques: 2 },
      { timestamp: '2026-12-07T00:00:00Z', count: 4, uniques: 1 },
      { timestamp: '2026-12-08T00:00:00Z', count: 50, uniques: 50 },
    ];
    expect(sumTraffic(days, series)).toEqual({ count: 7, uniques: 3 });
    expect(sumTraffic(days, undefined)).toEqual({ count: 0, uniques: 0 });
  });
});

describe('countExternal', () => {
  it('does not count the owner or bots and distinguishes issue from PR', () => {
    const items = [
      { user: { login: 'Owner', type: 'User' } },
      { user: { login: 'dependabot[bot]', type: 'Bot' } },
      { user: { login: 'anna', type: 'User' } },
      { user: { login: 'bo', type: 'User' }, pull_request: {} },
      { user: null },
    ];
    expect(countExternal(items, 'owner')).toEqual({ issues: 1, prs: 1 });
  });
});

describe('upsertCsv', () => {
  const row = (week: string, views: number) => ({
    ...buildRow({
      today: d('2026-12-08'),
      views: { views: [] },
      clones: { clones: [] },
      repo: { stargazers_count: 1 },
      external: { issues: 0, prs: 0 },
    }),
    week,
    views,
  });

  it('adds, sorts and replaces the same week', () => {
    let { text } = upsertCsv('', row('2026-W51', 1));
    expect(text.split('\n')[0]).toBe(COLUMNS.join(','));
    text = upsertCsv(text, row('2026-W50', 2)).text;
    const replaced = upsertCsv(text, row('2026-W50', 9));
    expect(replaced.action).toBe('replaced');
    const lines = replaced.text.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1].startsWith('2026-W50,')).toBe(true);
    expect(lines[1].split(',')[2]).toBe('9');
  });

  it('skips an existing week in skip mode', () => {
    const { text } = upsertCsv('', row('2026-W50', 2));
    const res = upsertCsv(text, row('2026-W50', 9), 'skip');
    expect(res.action).toBe('skipped');
    expect(res.text).toBe(text);
  });
});
