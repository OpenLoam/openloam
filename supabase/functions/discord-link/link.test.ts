// Deno test: deno test --allow-env supabase/functions/discord-link/
import { assertEquals } from 'jsr:@std/assert@1';
import { signState } from '../_shared/signedState.ts';
import { confirmLink, signProof, stateUser, unlinkDiscord, type LinkDb } from './link.ts';

const SECRET = 'test-secret';
const ID = '123456789012345678';
const linkDb = (over: Partial<LinkDb> = {}) => {
  const saved: string[][] = [];
  const db: LinkDb = {
    linkedId: async () => null, isTaken: async () => false,
    save: async (u, d) => { saved.push([u, d]); return 'ok'; }, ...over,
  };
  return { db, saved };
};

Deno.test('the person who started the flow gets the account that was approved', async () => {
  const { db, saved } = linkDb();
  assertEquals(await confirmLink(db, SECRET, 'u1', await signProof(SECRET, 'u1', ID)), 'linked');
  assertEquals(saved, [['u1', ID]]);
});

Deno.test('someone else than the one who started the flow: nothing is saved', async () => {
  const { db, saved } = linkDb();
  assertEquals(await confirmLink(db, SECRET, 'u2', await signProof(SECRET, 'u1', ID)), 'wrong_account');
  assertEquals(saved, []);
});

Deno.test('a proof must be ours, whole and valid, and a state is not a proof', async () => {
  const { db, saved } = linkDb();
  const proof = await signProof(SECRET, 'u1', ID);
  for (const bad of [undefined, 1, '', 'a.b', `${proof}x`, await signProof('other', 'u1', ID)]) {
    assertEquals(await confirmLink(db, SECRET, 'u1', bad), 'expired');
  }
  assertEquals(await confirmLink(db, SECRET, 'u1', await signState(SECRET, 'u1')), 'error');
  assertEquals(await confirmLink(db, SECRET, 'u1', await signProof(SECRET, 'u1', '../1')), 'error');
  assertEquals(saved, []);
  assertEquals(await stateUser(SECRET, proof), null);
  assertEquals(await stateUser(SECRET, await signState(SECRET, 'u1')), 'u1');
});

Deno.test('already linked, taken and missing profile', async () => {
  const confirm = async (over: Partial<LinkDb>) => confirmLink(linkDb(over).db, SECRET, 'u1', await signProof(SECRET, 'u1', ID));
  assertEquals(await confirm({ linkedId: async () => ID }), 'linked');
  assertEquals(await confirm({ linkedId: async () => '999999999999999999' }), 'already_linked');
  assertEquals(await confirm({ linkedId: async () => undefined }), 'error');
  assertEquals(await confirm({ isTaken: async () => true }), 'taken');
  assertEquals(await confirm({ save: async () => 'taken' }), 'taken');
});

const unlink = async (opts: { linked?: string | null; fails?: string; configured?: boolean } = {}) => {
  const log: string[] = [];
  const done = await unlinkDiscord({
    linkedId: async () => (opts.linked === undefined ? ID : opts.linked),
    activeRoles: async () => [{ id: 'row1', discord_role_id: 'r1' }, { id: 'row2', discord_role_id: null }],
    markRoleRemoved: async (id) => { log.push(`marked ${id}`); },
    clear: async () => { log.push('cleared'); },
  }, opts.configured === false ? null : async (_d, r) => { log.push(`removed ${r}`); return r !== opts.fails; }, 'member', 'u1');
  return { done, log };
};

Deno.test('unlinking removes every role before the account is cleared', async () => {
  assertEquals(await unlink(), { done: true, log: ['removed r1', 'marked row1', 'marked row2', 'removed member', 'cleared'] });
});

Deno.test('Discord fails: the account stays linked', async () => {
  assertEquals(await unlink({ fails: 'r1' }), { done: false, log: ['removed r1'] });
  assertEquals((await unlink({ fails: 'member' })).log.includes('cleared'), false);
});

Deno.test('nothing linked, or Discord not configured: only cleared', async () => {
  assertEquals(await unlink({ linked: null }), { done: true, log: ['cleared'] });
  assertEquals(await unlink({ configured: false }), { done: true, log: ['cleared'] });
});
