// Deno test: deno test --allow-env supabase/functions/delete-account/
import { assertEquals } from 'jsr:@std/assert@1';
import { deleteAccount, type DeleteAccountDeps } from './handler.ts';

function fake(over: Partial<DeleteAccountDeps> = {}) {
  const calls: string[] = [];
  const deps: DeleteAccountDeps = {
    discordUserId: () => Promise.resolve('d1'),
    discordRoleIds: () => Promise.resolve(['r1', 'r2', 'r1']),
    discordConfigured: true,
    removeDiscordRole: (d, r) => { calls.push(`remove:${d}:${r}`); return Promise.resolve(true); },
    pseudonymize: () => { calls.push('pseudonymize'); return Promise.resolve(); },
    removeInstructorPhotos: (id) => { calls.push(`photos:${id}`); return Promise.resolve(); },
    deleteUser: () => { calls.push('delete'); return Promise.resolve(null); },
    ...over,
  };
  return { deps, calls };
}

Deno.test('removes roles and pseudonymises before deleting the user', async () => {
  const { deps, calls } = fake();
  const res = await deleteAccount(deps, 'u1');
  assertEquals(res, { ok: true, warnings: [] });
  assertEquals(calls, ['remove:d1:r1', 'remove:d1:r2', 'pseudonymize', 'photos:u1', 'delete']);
});

Deno.test('skips Discord when not configured', async () => {
  const { deps, calls } = fake({ discordConfigured: false });
  const res = await deleteAccount(deps, 'u1');
  assertEquals(res.ok, true);
  assertEquals(calls, ['pseudonymize', 'photos:u1', 'delete']);
});

Deno.test('skips Discord when the account is not linked', async () => {
  const { deps, calls } = fake({ discordUserId: () => Promise.resolve(null) });
  await deleteAccount(deps, 'u1');
  assertEquals(calls, ['pseudonymize', 'photos:u1', 'delete']);
});

Deno.test('a failing Discord removal does not stop the deletion', async () => {
  const { deps, calls } = fake({ removeDiscordRole: () => Promise.resolve(false) });
  const res = await deleteAccount(deps, 'u1');
  assertEquals(res, { ok: true, warnings: ['discord_role_failed', 'discord_role_failed'] });
  assertEquals(calls, ['pseudonymize', 'photos:u1', 'delete']);
});

Deno.test('a throwing Discord step does not stop the deletion', async () => {
  const { deps, calls } = fake({ discordRoleIds: () => Promise.reject(new Error('boom')) });
  const res = await deleteAccount(deps, 'u1');
  assertEquals(res, { ok: true, warnings: ['discord_failed'] });
  assertEquals(calls, ['pseudonymize', 'photos:u1', 'delete']);
});

Deno.test('a failing pseudonymisation does not stop the deletion', async () => {
  const { deps, calls } = fake({ pseudonymize: () => Promise.reject(new Error('rpc')) });
  const res = await deleteAccount(deps, 'u1');
  assertEquals(res, { ok: true, warnings: ['pseudonymize_failed'] });
  assertEquals(calls.at(-1), 'delete');
});

Deno.test('a failing photo removal does not stop the deletion', async () => {
  const { deps, calls } = fake({ removeInstructorPhotos: () => Promise.reject(new Error('storage')) });
  const res = await deleteAccount(deps, 'u1');
  assertEquals(res, { ok: true, warnings: ['instructor_photos_failed'] });
  assertEquals(calls.at(-1), 'delete');
});

Deno.test('reports an error when the user cannot be deleted', async () => {
  const { deps } = fake({ deleteUser: () => Promise.resolve('nope') });
  const res = await deleteAccount(deps, 'u1');
  assertEquals(res, { ok: false, error: 'nope', warnings: [] });
});
