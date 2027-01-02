import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import type { AuthzResult } from '../_shared/authz.ts';
import { buildResetEmail, handleReset, type Deps } from './handler.ts';

const ADMIN = 'a0000000-0000-4000-8000-000000000001';
const INA = 'a0000000-0000-4000-8000-000000000002';
const admin: AuthzResult = { ok: true, userId: ADMIN, email: null, isAdmin: true, isInstructor: false };
const site = { from: 'My site <no-reply@example.com>', siteUrl: 'https://example.com', siteName: 'My site', contactEmail: 'hi@example.com' };

function world(over: Partial<Deps> = {}) {
  const calls: string[] = [];
  const mails: { to: string; subject: string; html: string }[] = [];
  const deps: Deps = {
    authorize: () => Promise.resolve(admin),
    reset: (id, by) => { calls.push(`${id} by ${by}`); return Promise.resolve(1); },
    person: () => Promise.resolve({ email: 'ina@example.com', name: 'Ina', lang: 'en' }),
    site: () => Promise.resolve(site),
    sendMail: (m) => { mails.push(m); return Promise.resolve({ ok: true }); },
    ...over,
  };
  return { deps, calls, mails };
}

Deno.test('an admin resets somebody, who is told by email', async () => {
  const w = world();
  assertEquals(await handleReset({ userId: INA }, w.deps), { status: 200, body: { reset: true, mailed: true } });
  assertEquals(w.calls, [`${INA} by ${ADMIN}`]);
  assertEquals(w.mails.map((m) => m.to), ['ina@example.com']);
});

Deno.test('only an admin, and never their own', async () => {
  for (const [reason, status] of [['forbidden', 403], ['no_token', 401], ['invalid_session', 401]] as const) {
    const w = world({ authorize: () => Promise.resolve({ ok: false, reason }) });
    assertEquals((await handleReset({ userId: INA }, w.deps)).status, status);
    assertEquals([w.calls, w.mails], [[], []]);
  }
  const own = world();
  assertEquals(await handleReset({ userId: ADMIN.toUpperCase() }, own.deps), { status: 400, body: { error: 'two_step_own_reset' } });
  for (const body of [null, {}, { userId: 'x' }, { userId: [INA] }]) assertEquals((await handleReset(body, own.deps)).status, 400);
  assertEquals(own.calls, []);
});

Deno.test('nothing to reset ⇒ no email', async () => {
  const none = world({ reset: () => Promise.resolve(0) });
  assertEquals(await handleReset({ userId: INA }, none.deps), { status: 409, body: { error: 'two_step_nothing' } });
  const gone = world({ person: () => Promise.resolve(null) });
  assertEquals((await handleReset({ userId: INA }, gone.deps)).status, 404);
  assertEquals([none.mails, gone.mails, gone.calls], [[], [], []]);
});

Deno.test('the admin is told when the email could not be sent', async () => {
  const refused = world({ sendMail: () => Promise.resolve({ ok: false }) });
  assertEquals((await handleReset({ userId: INA }, refused.deps)).body, { reset: true, mailed: false });
  const noSite = world({ site: () => Promise.reject(new Error('SITE_URL')) });
  assertEquals((await handleReset({ userId: INA }, noSite.deps)).body, { reset: true, mailed: false });
});

Deno.test('the email escapes what it shows, in HTML only', () => {
  const mail = buildResetEmail({ email: 'x@example.com', name: '<b>Ina</b>', lang: 'en' }, { ...site, siteName: 'A & B' });
  assertStringIncludes(mail.subject, 'A & B');
  assertStringIncludes(mail.html, '&lt;b&gt;Ina');
  assertStringIncludes(mail.html, 'A &amp; B');
  assertStringIncludes(mail.html, 'mailto:hi@example.com');
  assert(!/\{\{/.test(mail.html + mail.subject));
  assert(!buildResetEmail({ email: 'x', name: null, lang: 'en' }, { ...site, contactEmail: '' }).html.includes('mailto:'));
});
