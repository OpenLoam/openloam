import { assertEquals } from 'jsr:@std/assert@1';
import { escapeLike, resolveCouponId } from './couponId.ts';

function fakeDb(rows: { id: string }[] | null, error: unknown = null) {
  const seen: { table?: string; pattern?: string; deletedNull?: boolean; limit?: number } = {};
  const q = {
    select() { return q; },
    ilike(_c: string, p: string) { seen.pattern = p; return q; },
    is(c: string, v: null) { seen.deletedNull = c === 'deleted_at' && v === null; return q; },
    limit(n: number) { seen.limit = n; return Promise.resolve({ data: rows, error }); },
  };
  return { seen, from(t: string) { seen.table = t; return q; } };
}

Deno.test('id from the validation response is used without a lookup', async () => {
  const db = fakeDb([{ id: 'x' }]);
  assertEquals(await resolveCouponId(db, 'A', 'k-1'), 'k-1');
  assertEquals(db.seen.table, undefined);
});

Deno.test('fallback: one match gives an id, the lookup filters removed and limits to 2', async () => {
  const db = fakeDb([{ id: 'k-2' }]);
  assertEquals(await resolveCouponId(db, 'VÅR10', null), 'k-2');
  assertEquals(db.seen, { table: 'coupons', pattern: 'VÅR10', deletedNull: true, limit: 2 });
});

Deno.test('fallback: no match, two matches and errors give null', async () => {
  assertEquals(await resolveCouponId(fakeDb([]), 'A', undefined), null);
  assertEquals(await resolveCouponId(fakeDb([{ id: '1' }, { id: '2' }]), 'A', null), null);
  assertEquals(await resolveCouponId(fakeDb(null, { message: 'x' }), 'A', null), null);
});

Deno.test('escapeLike escapes backslash, percent and underscore', async () => {
  assertEquals(escapeLike('A_B%C\\D'), 'A\\_B\\%C\\\\D');
  const db = fakeDb([{ id: 'k' }]);
  await resolveCouponId(db, 'A_B%', null);
  assertEquals(db.seen.pattern, 'A\\_B\\%');
});
