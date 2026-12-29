// Deno test: deno test --allow-env supabase/functions/discord-remove-enrollment-role/
import { assertEquals } from 'jsr:@std/assert@1';
import { removeEnrollmentRoles, removeRoleTolerant, type RolesDb, type RoleRow } from './logic.ts';

function fakeDb(opts: { status: string | null; discordId: string | null; rows: RoleRow[] }) {
  const marked: string[] = [];
  const db: RolesDb = {
    enrollmentStatus: () => Promise.resolve(opts.status),
    discordUserId: () => Promise.resolve(opts.discordId),
    activeRoles: () => Promise.resolve(opts.rows),
    markRoleRemoved: (id) => { marked.push(id); return Promise.resolve(); },
  };
  return { db, marked };
}

Deno.test('touches nothing if the enrollment is not removed', async () => {
  const { db, marked } = fakeDb({ status: 'paid', discordId: 'd1', rows: [{ id: 'r1', discord_role_id: 'role1' }] });
  const called: string[] = [];
  const res = await removeEnrollmentRoles(db, (_u, r) => { called.push(r); return Promise.resolve(true); }, 'u', 'c');
  assertEquals(res, { ok: false, status: 'not_removed', rolesRemoved: 0 });
  assertEquals(called, []);
  assertEquals(marked, []);
});

Deno.test('removes the role in Discord and marks the row', async () => {
  const { db, marked } = fakeDb({ status: 'removed', discordId: 'd1', rows: [{ id: 'r1', discord_role_id: 'role1' }] });
  const called: string[] = [];
  const res = await removeEnrollmentRoles(db, (u, r) => { called.push(`${u}:${r}`); return Promise.resolve(true); }, 'u', 'c');
  assertEquals(res, { ok: true, status: 'removed', rolesRemoved: 1 });
  assertEquals(called, ['d1:role1']);
  assertEquals(marked, ['r1']);
});

Deno.test('without a linked Discord account only the row is marked', async () => {
  const { db, marked } = fakeDb({ status: 'removed', discordId: null, rows: [{ id: 'r1', discord_role_id: 'role1' }] });
  let called = 0;
  const res = await removeEnrollmentRoles(db, () => { called++; return Promise.resolve(true); }, 'u', 'c');
  assertEquals(res.ok, true);
  assertEquals(called, 0);
  assertEquals(marked, ['r1']);
});

Deno.test('Discord error leaves the row active so that it is possible to retry', async () => {
  const { db, marked } = fakeDb({ status: 'removed', discordId: 'd1', rows: [{ id: 'r1', discord_role_id: 'role1' }] });
  const res = await removeEnrollmentRoles(db, () => Promise.resolve(false), 'u', 'c');
  assertEquals(res, { ok: false, status: 'discord_failed', rolesRemoved: 0 });
  assertEquals(marked, []);
});

Deno.test('no active roles gives ok without a call', async () => {
  const { db } = fakeDb({ status: 'removed', discordId: 'd1', rows: [] });
  const res = await removeEnrollmentRoles(db, () => Promise.reject(new Error('ska inte anropas')), 'u', 'c');
  assertEquals(res, { ok: true, status: 'removed', rolesRemoved: 0 });
});

Deno.test('removeRoleTolerant: 204 and 404 (has left the server) are success, 403/500 are errors', async () => {
  const bot = (status: number) => () => Promise.resolve(new Response(status === 204 ? null : 'x', { status }));
  assertEquals(await removeRoleTolerant(bot(204), 'g', 'u', 'r'), true);
  assertEquals(await removeRoleTolerant(bot(404), 'g', 'u', 'r'), true);
  assertEquals(await removeRoleTolerant(bot(403), 'g', 'u', 'r'), false);
  assertEquals(await removeRoleTolerant(bot(500), 'g', 'u', 'r'), false);
});

Deno.test('cancelled invoice (cancelled) also removes the roles', async () => {
  const { db, marked } = fakeDb({ status: 'cancelled', discordId: 'd1', rows: [{ id: 'r1', discord_role_id: 'role1' }] });
  const res = await removeEnrollmentRoles(db, () => Promise.resolve(true), 'u', 'c');
  assertEquals(res, { ok: true, status: 'removed', rolesRemoved: 1 });
  assertEquals(marked, ['r1']);
});

Deno.test('invoiced and paid are never touched', async () => {
  for (const status of ['invoiced', 'paid', 'free']) {
    const { db, marked } = fakeDb({ status, discordId: 'd1', rows: [{ id: 'r1', discord_role_id: 'role1' }] });
    const res = await removeEnrollmentRoles(db, () => Promise.resolve(true), 'u', 'c');
    assertEquals(res, { ok: false, status: 'not_removed', rolesRemoved: 0 });
    assertEquals(marked, []);
  }
});
