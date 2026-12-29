// Deno test: deno test --allow-env supabase/functions/_shared/marketingConsent.test.ts
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { filterByCategory, isOptInCategory, type PrefsDb } from './marketingConsent.ts';

const ROWS = [
  { user_id: 'ja', category: 'nyheter', opted_in: true },
  { user_id: 'nej', category: 'nyheter', opted_in: false },
  { user_id: 'nej', category: 'kursaktiviteter', opted_in: false },
];

function db(fail = false): PrefsDb {
  return {
    from: () => ({
      select: () => ({
        eq: (_c: string, cat: unknown) => ({
          eq: (_c2: string, opt: unknown) => Promise.resolve(fail
            ? { data: null, error: { message: 'nere' } }
            : { data: ROWS.filter((r) => r.category === cat && r.opted_in === opt).map(({ user_id }) => ({ user_id })), error: null }),
        }),
      }),
    }),
  };
}

const people = [{ id: 'ja' }, { id: 'nej' }, { id: 'ingen' }];
const ids = (r: { id: string }[]) => r.map((p) => p.id);

Deno.test('opt-in categories: nyheter, marknadsforing, nykurser', () => {
  assertEquals(['nyheter', 'marknadsforing', 'nykurser', 'kursaktiviteter', 'kursinfo'].map(isOptInCategory), [true, true, true, false, false]);
});

Deno.test('opt-in: only an explicit yes, missing row = no', async () => {
  assertEquals(ids(await filterByCategory(db(), 'nyheter', people, (p) => p.id)), ['ja']);
});

Deno.test('course activities: everyone except those who said no', async () => {
  assertEquals(ids(await filterByCategory(db(), 'kursaktiviteter', people, (p) => p.id)), ['ja', 'ingen']);
});

Deno.test('course info: everyone, no database query', async () => {
  assertEquals(ids(await filterByCategory(db(true), 'kursinfo', people, (p) => p.id)), ['ja', 'nej', 'ingen']);
});

Deno.test('read errors are thrown (better no send than the wrong recipient)', async () => {
  await assertRejects(() => filterByCategory(db(true), 'nyheter', people, (p) => p.id));
});
