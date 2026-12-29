// Deno test: deno test --allow-env supabase/functions/_shared/checkoutSessionLink.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { linkSessionAndClosePrevious } from './checkoutSessionLink.ts';

function setup(previous: string | null, opts: { linkFails?: boolean; status?: string } = {}) {
  const row: Record<string, unknown> = { id: 'en1', stripe_session_id: previous, payment_status: opts.status ?? 'pending' };
  const log: string[] = [];
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { ...row }, error: null }) }) }),
      update: (p: { stripe_session_id: string }) => ({
        eq: (k1: string, v1: string) => ({ eq: (k2: string, v2: string) => ({ select: () => {
          if (opts.linkFails) return Promise.resolve({ data: null, error: { message: 'down' } });
          if (row[k1] !== v1 || row[k2] !== v2) return Promise.resolve({ data: [], error: null });
          row.stripe_session_id = p.stripe_session_id;
          log.push(`link ${p.stripe_session_id}`);
          return Promise.resolve({ data: [{ id: 'en1' }], error: null });
        } }) }),
      }),
    }),
  };
  const expire = (id: string) => { log.push(`expire ${id}`); return Promise.resolve(); };
  return { row, log, db, expire };
}

Deno.test('the new session is linked before the previous one is closed', async () => {
  const s = setup('cs_old');
  await linkSessionAndClosePrevious(s.db, 'en1', 'cs_new', s.expire);
  assertEquals(s.log, ['link cs_new', 'expire cs_old']);
});

Deno.test('first purchase attempt: nothing to close', async () => {
  const s = setup(null);
  await linkSessionAndClosePrevious(s.db, 'en1', 'cs_new', s.expire);
  assertEquals(s.log, ['link cs_new']);
});

Deno.test('Stripe refuses to close it (already paid): the new purchase goes on', async () => {
  const s = setup('cs_old');
  const res = await linkSessionAndClosePrevious(s.db, 'en1', 'cs_new', () => Promise.reject(new Error('Only open sessions can be expired')));
  assertEquals(res.error, null);
  assertEquals(s.row.stripe_session_id, 'cs_new');
});

Deno.test('the link failed: the previous session stays open, since the row still points at it', async () => {
  const s = setup('cs_old', { linkFails: true });
  const res = await linkSessionAndClosePrevious(s.db, 'en1', 'cs_new', s.expire);
  assertEquals(res.error?.message, 'down'); // the caller gives up the purchase
  assertEquals(s.log, []);
});

Deno.test('no pending row to link (paid, failed or deleted meanwhile): an error, and nothing is changed or closed', async () => {
  for (const [id, status] of [['en1', 'paid'], ['en1', 'failed'], ['gone', 'pending']]) {
    const s = setup('cs_old', { status });
    const res = await linkSessionAndClosePrevious(s.db, id, 'cs_new', s.expire);
    assertEquals(res.error?.message, 'no pending enrollment');
    assertEquals(s.row.stripe_session_id, 'cs_old');
    assertEquals(s.log, []);
  }
});
