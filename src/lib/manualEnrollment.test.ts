import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { parseEntries, summarize } from './manualEnrollment';

describe('parseEntries', () => {
  it('parses different row formats', () => {
    const { entries, invalid } = parseEntries([
      'kim@example.com',
      'Ada Lind, ada@example.com',
      'bo@example.com; Bo Ek',
      '"Cecilia Ö" <Cecilia@Example.com>',
      'dan@example.com\tDan',
    ].join('\n'));
    expect(entries).toEqual([
      { email: 'kim@example.com', name: null },
      { email: 'ada@example.com', name: 'Ada Lind' },
      { email: 'bo@example.com', name: 'Bo Ek' },
      { email: 'cecilia@example.com', name: 'Cecilia Ö' },
      { email: 'dan@example.com', name: 'Dan' },
    ]);
    expect(invalid).toEqual([]);
  });

  it('skips empty rows, header row and duplicates', () => {
    const { entries, invalid } = parseEntries('namn,e-post\n\nkim@example.com\nKIM@example.com, Annan\n');
    expect(entries).toEqual([{ email: 'kim@example.com', name: null }]);
    expect(invalid).toEqual([]);
  });

  it('rows without email are invalid', () => {
    const { entries, invalid } = parseEntries('bara ett namn\nkim@example\nok@example.com');
    expect(entries.map((e) => e.email)).toEqual(['ok@example.com']);
    expect(invalid).toEqual(['bara ett namn', 'kim@example']);
  });
});

describe('summarize', () => {
  it('counts per outcome', () => {
    expect(summarize([
      { email: 'a', status: 'added' }, { email: 'b', status: 'added' }, { email: 'c', status: 'cohort_full' },
    ])).toEqual({ added: 2, cohort_full: 1 });
  });
});
