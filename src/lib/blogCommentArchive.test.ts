import { describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ ranges: [] as [number, number][], pages: [] as unknown[][] }));
vi.mock('@/integrations/supabase/client', () => {
  const b = {
    select: () => b, eq: () => b, order: () => b,
    range: async (from: number, to: number) => {
      calls.ranges.push([from, to]);
      return { data: calls.pages.shift() ?? [], error: null };
    },
  };
  return { supabase: { from: () => b } };
});

import { commentThreads, fetchArchiveRows, isMissingTable, parseCommentArchiveSetting, type ArchivedComment } from './blogCommentArchive';

describe('parseCommentArchiveSetting', () => {
  // The same cases as in supabase/tests/blog_comment_archive.sql.
  it.each([
    ['{"v":1,"enabled":false}', false], ['{"v":1,"enabled":true}', true], [null, true], [undefined, true], ['', true], ['{broken', true],
    ['null', true], ['[]', true], ['false', true], ['{"v":2,"enabled":false}', true], ['{"enabled":false}', true], ['{"v":1}', true],
    ['{"v":1,"enabled":"false"}', true],
  ])('%s ⇒ %s', (raw, enabled) => expect(parseCommentArchiveSetting(raw)).toEqual({ v: 1, enabled }));
});

describe('commentThreads', () => {
  const c = (id: string, parentId: string | null = null): ArchivedComment => ({ id, parentId, postedAt: null, role: 'reader', body: id });
  const shape = (list: ArchivedComment[]) => commentThreads(list).map((x) => [x.id, ...x.replies.map((r) => r.id)].join('>'));
  it('puts replies under their parent, also when the parent comes later', () => {
    expect(shape([c('b', 'a'), c('a'), c('x'), c('d', 'a')])).toEqual(['a>b>d', 'x']);
  });
  it('shows every comment even if the data is odd', () => {
    expect(shape([c('b', 'gone'), c('d', 'b')])).toEqual(['b', 'd']);
    expect(shape([c('a', 'b'), c('b', 'a')])).toEqual(['a', 'b']);
  });
});

it('reads more than one page', async () => {
  calls.pages = [Array(1000).fill({}), Array(3).fill({})];
  expect(await fetchArchiveRows()).toHaveLength(1003);
  expect(calls.ranges).toEqual([[0, 999], [1000, 1999]]);
});

it('isMissingTable recognises only a missing table', () => {
  expect(isMissingTable({ code: 'PGRST205' })).toBe(true);
  expect(isMissingTable({ code: '42P01' })).toBe(true);
  expect(isMissingTable({ code: '42501', message: 'permission denied for table blog_comment_archive' })).toBe(false);
});
