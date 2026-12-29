// Deno test: deno test --allow-env supabase/functions/enroll-participants/
import { assert, assertEquals, assertFalse, assertStringIncludes } from 'jsr:@std/assert@1';
import { handleEnrollParticipants, inviteLink, INSTRUCTOR_DAILY_LIMIT, MAX_PER_CALL, normalizeEntries, type Deps } from './handler.ts';
import type { AuthzResult } from '../_shared/authz.ts';
import type { SiteConfig } from '../_shared/config.ts';
import type { MailMessage } from '../_shared/mail.ts';

const COHORT = 'd0000000-0000-4000-8000-00000000000a';
const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const CALLER = 'a0000000-0000-4000-8000-000000000001';

const cfg = {
  siteUrl: 'https://kurs.example', siteDomain: 'kurs.example', siteName: 'S', ownerName: 'O', ownerAddress: '', ownerOrgNr: '', ownerVatNr: '', logoUrl: '',
  bookingUrl: '', senderEmail: 'hej@kurs.example', senderName: 'Sajten', contactEmail: 'hej@kurs.example',
  discordBotName: '', discordInviteUrl: '', discordVoiceUrl: '', from: 'Sajten <hej@kurs.example>', defaultLanguage: 'sv',
} satisfies SiteConfig;

const admin: AuthzResult = { ok: true, userId: CALLER, email: null, isAdmin: true, isInstructor: false };
const instructor: AuthzResult = { ok: true, userId: CALLER, email: null, isAdmin: false, isInstructor: true };

interface World {
  deps: Deps;
  mails: MailMessage[];
  enrolled: string[];
  deleted: string[];
  invited: string[];
  logged: { html: string; succeeded: number; failed: number }[];
}

function world(over: Partial<Deps> & { existing?: Record<string, string>; rpc?: Record<string, string>; mailOk?: boolean } = {}): World {
  const w: World = { mails: [], enrolled: [], deleted: [], invited: [], logged: [], deps: null as unknown as Deps };
  const existing = over.existing ?? { 'finns@ex.test': 'u-finns' };
  w.deps = {
    authorize: async () => admin,
    cohort: async (id) => (id === COHORT ? { course_id: COURSE, name: 'Vår', start_date: '2027-01-10', self_paced: false } : null),
    course: async () => ({ title: 'Kurs <A>', slug: 'kurs-a', description: null, language: 'sv' }),
    manualAddsLast24h: async () => 0,
    findProfileByEmail: async (email) => (existing[email] ? { id: existing[email], name: 'Kim Lind', unsubscribe_token: 'tok' } : null),
    profile: async (id) => ({ id, name: null, unsubscribe_token: 'tok-new' }),
    invite: async (email) => { w.invited.push(email); return { userId: `new-${email}`, hashedToken: `SECRET-${email.replace(/\W/g, '')}` }; },
    courseHasDrip: async () => false,
    deleteUser: async (id) => { w.deleted.push(id); },
    enroll: async (userId) => { w.enrolled.push(userId); return over.rpc?.[userId] ?? 'enrolled'; },
    siteConfig: async () => cfg,
    sendMail: async (m) => { w.mails.push(m); return { ok: over.mailOk ?? true }; },
    logSent: async (e) => { w.logged.push(e); },
    ...over,
  };
  return w;
}

const body = (entries: unknown[]) => ({ cohortId: COHORT, entries });

Deno.test('normalizeEntries: lower case, duplicates and invalid', () => {
  const { valid, invalid } = normalizeEntries([
    { email: ' Kim@Ex.TEST ', name: ' Kim ' }, { email: 'kim@ex.test', name: 'Annan' }, { email: 'inte-en-adress' }, { email: 42 }, { email: 'a@b.test' },
  ]);
  assertEquals(valid, [{ email: 'kim@ex.test', name: 'Kim' }, { email: 'a@b.test', name: null }]);
  assertEquals(invalid, ['inte-en-adress', '']);
});

Deno.test('400 without a valid cohort or list, and with too many addresses', async () => {
  const w = world();
  assertEquals((await handleEnrollParticipants({ cohortId: 'x', entries: [{ email: 'a@b.test' }] }, w.deps)).status, 400);
  assertEquals((await handleEnrollParticipants(body([]), w.deps)).status, 400);
  const many = Array.from({ length: MAX_PER_CALL + 1 }, (_, i) => ({ email: `p${i}@ex.test` }));
  assertEquals((await handleEnrollParticipants(body(many), w.deps)).status, 400);
});

Deno.test('the course is taken from the cohort and permission is checked against it', async () => {
  let checked = '';
  const w = world({ authorize: async (c) => { checked = c; return { ok: false, reason: 'forbidden' }; } });
  const r = await handleEnrollParticipants(body([{ email: 'finns@ex.test' }]), w.deps);
  assertEquals(r.status, 403);
  assertEquals(checked, COURSE);
  assertEquals(w.enrolled, []);
});

Deno.test('unknown cohort gives 404 without a permission lookup', async () => {
  const w = world();
  const r = await handleEnrollParticipants({ cohortId: 'd0000000-0000-4000-8000-0000000000ff', entries: [{ email: 'a@b.test' }] }, w.deps);
  assertEquals(r.status, 404);
});

Deno.test('admin: existing account is added, a new one is invited with a password link', async () => {
  const w = world();
  const r = await handleEnrollParticipants(body([{ email: 'finns@ex.test' }, { email: 'ny@ex.test', name: 'Ny Person' }]), w.deps);
  assertEquals(r.status, 200);
  assertEquals((r.body as { results: unknown[] }).results, [
    { email: 'finns@ex.test', status: 'added' },
    { email: 'ny@ex.test', status: 'invited' },
  ]);
  assertEquals(w.invited, ['ny@ex.test']);
  assertEquals(w.mails.length, 2);
  assertFalse(w.mails[0].html.includes('SECRET'));
  // The link goes via the site's /auth/confirm (open in locked mode, no Redirect URL needed).
  assertStringIncludes(w.mails[1].html, 'https://kurs.example/auth/confirm?token_hash=SECRET-nyextest&amp;type=invite&amp;next=/nytt-losenord');
  assertStringIncludes(w.mails[1].html, 'Välj lösenord');
  assertStringIncludes(w.mails[0].html, 'Kurs &lt;A&gt;'); // the course title is escaped
});

Deno.test('instructor: new and existing accounts are both reported as added', async () => {
  const w = world({ authorize: async () => instructor });
  const r = await handleEnrollParticipants(body([{ email: 'finns@ex.test' }, { email: 'ny@ex.test' }]), w.deps);
  assertEquals((r.body as { results: { status: string }[] }).results.map((x) => x.status), ['added', 'added']);
});

Deno.test('instructor: the daily limit', async () => {
  const w = world({ authorize: async () => instructor, manualAddsLast24h: async () => INSTRUCTOR_DAILY_LIMIT - 1 });
  const r = await handleEnrollParticipants(body([{ email: 'a@ex.test' }, { email: 'b@ex.test' }]), w.deps);
  assertEquals(r.status, 429);
  assertEquals(r.body, { error: 'daily_limit', remaining: 1 });
  assertEquals(w.enrolled, []);
});

Deno.test('admin has no daily limit', async () => {
  const w = world({ manualAddsLast24h: async () => 10_000 });
  assertEquals((await handleEnrollParticipants(body([{ email: 'finns@ex.test' }]), w.deps)).status, 200);
});

Deno.test('new account is removed when the enrollment did not happen; no mail', async () => {
  const w = world({ rpc: { 'new-ny@ex.test': 'cohort_full' } });
  const r = await handleEnrollParticipants(body([{ email: 'ny@ex.test' }]), w.deps);
  assertEquals((r.body as { results: unknown[] }).results, [{ email: 'ny@ex.test', status: 'cohort_full' }]);
  assertEquals(w.deleted, ['new-ny@ex.test']);
  assertEquals(w.mails, []);
  assertEquals(w.logged, []);
});

Deno.test('existing account is never removed, and the outcomes from the RPC are passed on', async () => {
  const w = world({
    existing: { 'a@ex.test': 'u-a', 'b@ex.test': 'u-b', 'c@ex.test': 'u-c' },
    rpc: { 'u-a': 'already_enrolled', 'u-b': 'removed', 'u-c': 'checkout_pending' },
  });
  const r = await handleEnrollParticipants(body([{ email: 'a@ex.test' }, { email: 'b@ex.test' }, { email: 'c@ex.test' }]), w.deps);
  assertEquals((r.body as { results: { status: string }[] }).results.map((x) => x.status), ['already_enrolled', 'removed', 'checkout_pending']);
  assertEquals(w.deleted, []);
  assertEquals(w.mails, []);
});

Deno.test('RPC error gives failed for that address but the rest continue', async () => {
  const w = world({
    existing: { 'a@ex.test': 'u-a', 'b@ex.test': 'u-b' },
    enroll: async (uid) => { if (uid === 'u-a') throw new Error('db'); return 'enrolled'; },
  });
  const r = await handleEnrollParticipants(body([{ email: 'a@ex.test' }, { email: 'b@ex.test' }]), w.deps);
  assertEquals((r.body as { results: { status: string }[] }).results.map((x) => x.status), ['failed', 'added']);
});

Deno.test('failed invitation gives failed', async () => {
  const w = world({ invite: async () => null });
  const r = await handleEnrollParticipants(body([{ email: 'ny@ex.test' }]), w.deps);
  assertEquals((r.body as { results: unknown[] }).results, [{ email: 'ny@ex.test', status: 'failed' }]);
});

Deno.test('mail error does not stop the enrollment and is marked', async () => {
  const w = world({ mailOk: false });
  const r = await handleEnrollParticipants(body([{ email: 'finns@ex.test' }]), w.deps);
  assertEquals((r.body as { results: unknown[] }).results, [{ email: 'finns@ex.test', status: 'added', mailFailed: true }]);
  assertEquals(w.logged[0].failed, 1);
});

Deno.test('the log copy contains neither the invitation link nor the name', async () => {
  const w = world();
  await handleEnrollParticipants(body([{ email: 'ny@ex.test', name: 'Hemlig Person' }]), w.deps);
  assertEquals(w.logged.length, 1);
  assertFalse(w.logged[0].html.includes('SECRET'));
  assertFalse(w.logged[0].html.includes('Hemlig'));
  assert(w.logged[0].succeeded === 1);
});

Deno.test('missing site address gives 503 before anything is done', async () => {
  const w = world({ siteConfig: async () => { throw new Error('SITE_URL saknas'); } });
  const r = await handleEnrollParticipants(body([{ email: 'ny@ex.test' }]), w.deps);
  assertEquals(r.status, 503);
  assertEquals(w.invited, []);
  assertEquals(w.enrolled, []);
});

Deno.test('invalid addresses are reported as invalid', async () => {
  const w = world();
  const r = await handleEnrollParticipants(body([{ email: 'trasig' }, { email: 'finns@ex.test' }]), w.deps);
  assertEquals((r.body as { results: unknown[] }).results, [
    { email: 'trasig', status: 'invalid' },
    { email: 'finns@ex.test', status: 'added' },
  ]);
});

Deno.test('inviteLink: the site confirm page with type and next step', () => {
  assertEquals(inviteLink('https://kurs.example', 'abc_123'),
    'https://kurs.example/auth/confirm?token_hash=abc_123&type=invite&next=/nytt-losenord');
});

Deno.test('mail text: future cohort with drip does not say "start right away"', async () => {
  const w = world({ courseHasDrip: async () => true });
  await handleEnrollParticipants(body([{ email: 'finns@ex.test' }]), w.deps);
  const html = w.mails[0].html;
  assertStringIncludes(html, 'Din omgång <strong>Vår</strong> startar');
  assertStringIncludes(html, 'Modulerna öppnas stegvis');
  assertFalse(html.includes('börja direkt'));
  assertFalse(html.includes('när du är redo'));
});
