// Deno test: deno test --allow-env supabase/functions/_shared/platformPublicFlag.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { type FlagDb, PLATFORM_CONNECTED_KEY, writePlatformConnected } from './platformPublicFlag.ts';

function mockDb(result: { error: unknown } | 'throw') {
  const rows: { key: string; value: string }[] = [];
  const conflicts: string[] = [];
  const db: FlagDb = {
    from: () => ({
      upsert: (row, opts) => {
        if (result === 'throw') return Promise.reject(new Error('nät'));
        rows.push({ key: row.key, value: row.value });
        conflicts.push(opts.onConflict);
        return Promise.resolve(result);
      },
    }),
  };
  return { db, rows, conflicts };
}

Deno.test('writes only true/false under the public key', async () => {
  const m = mockDb({ error: null });
  assertEquals(await writePlatformConnected(m.db, true), true);
  assertEquals(await writePlatformConnected(m.db, false), true);
  assertEquals(m.rows, [
    { key: PLATFORM_CONNECTED_KEY, value: 'true' },
    { key: PLATFORM_CONNECTED_KEY, value: 'false' },
  ]);
  assertEquals(m.conflicts, ['key', 'key']);
});

Deno.test('errors give false and are logged, never thrown', async () => {
  const orig = console.error;
  const logged: string[] = [];
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
  try {
    assertEquals(await writePlatformConnected(mockDb({ error: { message: 'x' } }).db, true), false);
    assertEquals(await writePlatformConnected(mockDb('throw').db, true), false);
    assertEquals(logged.length, 2);
  } finally {
    console.error = orig;
  }
});
