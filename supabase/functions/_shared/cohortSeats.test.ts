import { assertEquals } from 'jsr:@std/assert@1';
import {
  cohortFull, isCohortFull, seatsTaken, checkoutExpiresAt, reservedUntilIso, CHECKOUT_SESSION_MINUTES,
} from './cohortSeats.ts';

Deno.test('unlimited cap is never full', () => {
  assertEquals(isCohortFull(null, 999), false);
  assertEquals(isCohortFull(undefined, 0), false);
});

Deno.test('full at the cap and above', () => {
  assertEquals(isCohortFull(5, 4), false);
  assertEquals(isCohortFull(5, 5), true);
  assertEquals(isCohortFull(5, 7), true);
  assertEquals(isCohortFull(0, 0), true);
});

Deno.test('seatsTaken finds the right cohort, a missing cohort gives null', () => {
  const rows = [
    { cohort_id: 'a', max_participants: 3, taken: 2 },
    { cohort_id: 'b', max_participants: null, taken: 9 },
  ];
  assertEquals(seatsTaken(rows, 'a'), { max: 3, taken: 2 });
  assertEquals(seatsTaken(rows, 'b'), { max: null, taken: 9 });
  assertEquals(seatsTaken(rows, 'c'), null);
  assertEquals(seatsTaken(null, 'a'), null);
});

Deno.test('cohortFull responds 403 cohort_full with CORS', async () => {
  const res = cohortFull({ 'Access-Control-Allow-Origin': '*' });
  assertEquals(res.status, 403);
  assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*');
  assertEquals(await res.json(), { error: 'cohort_full' });
});

Deno.test('The Stripe session expires after at least 30 minutes and the reservation gets exactly the same time', () => {
  const now = 1_700_000_000_000;
  const diff = checkoutExpiresAt(now) - Math.floor(now / 1000);
  assertEquals(diff, CHECKOUT_SESSION_MINUTES * 60);
  assertEquals(diff >= 30 * 60, true);
  assertEquals(new Date(reservedUntilIso(checkoutExpiresAt(now))).getTime(), checkoutExpiresAt(now) * 1000);
});

// ── platform errors release the seat reservation ──────────────────────────
import { assertRejects } from 'jsr:@std/assert@1';
import { createSessionOrReleaseSeat } from './cohortSeats.ts';
import { createPlatformOps, PlatformOpsError } from './stripeOps.ts';

Deno.test('createSessionOrReleaseSeat: successful session does not release the seat', async () => {
  let released = 0;
  const s = await createSessionOrReleaseSeat(() => Promise.resolve({ id: 'cs_1' }), () => { released++; return Promise.resolve(); });
  assertEquals(s, { id: 'cs_1' });
  assertEquals(released, 0);
});

Deno.test('createSessionOrReleaseSeat: platform down ⇒ the seat is released and the same error is rethrown', async () => {
  let released = 0;
  const ops = createPlatformOps(
    { url: 'https://platform.example', installationId: 'i', secrets: ['s'] }, 'acct_1', false,
    (() => Promise.resolve({ ok: false, code: 'platform_unavailable' })) as never,
  );
  const err = await assertRejects(
    () => createSessionOrReleaseSeat(() => ops.createCheckoutSession({ mode: 'payment' }), () => { released++; return Promise.resolve(); }),
    PlatformOpsError,
  );
  assertEquals(err.code, 'platform_unavailable');
  assertEquals(released, 1);
});

Deno.test('createSessionOrReleaseSeat: an error on release does not hide the original error', async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const err = await assertRejects(
      () => createSessionOrReleaseSeat(() => Promise.reject(new PlatformOpsError('account_mismatch')), () => Promise.reject(new Error('db'))),
      PlatformOpsError,
    );
    assertEquals(err.code, 'account_mismatch');
  } finally {
    console.error = orig;
  }
});
