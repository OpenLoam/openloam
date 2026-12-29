import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import type { PersonalizeDb } from '../_shared/emailPersonalize.ts';
import type { MailMessage, MailResult } from '../_shared/mail.ts';
import { handleAutomations, type ClaimedMail, type Deps, type Template } from './handler.ts';

const SECRET = 's'.repeat(40);
const req = (auth = `Bearer ${SECRET}`) => new Request('https://x.test/', { method: 'POST', headers: { Authorization: auth } });
const mail = (n: number, extra: Partial<ClaimedMail> = {}): ClaimedMail => ({
  log_id: `l${n}`, automation_id: 'a1', trigger_type: 'enrolled', template_id: 't1', user_id: `u${n}`, email: `u${n}@ex.test`,
  unsubscribe_token: `tok${n}`, preferred_language: 'sv', ref_id: 'c1', starts_at: null, ...extra,
});
const template: Template = { id: 't1', subject: 'Hej {{first_name}}', subject_en: '', html: '<p>{{name}}</p>', html_en: '', email_type: 'kursaktiviteter' };

/** Answers every table with its rows; enough for the personalizer. */
function fakeDb(tables: Record<string, unknown[]>): PersonalizeDb {
  return { from(t: string) {
    const rows = tables[t] ?? [];
    const b: Record<string, unknown> = { maybeSingle: () => Promise.resolve({ data: rows[0] ?? null }), then: (ok: (v: unknown) => unknown) => ok({ data: rows }) };
    for (const m of ['select', 'in', 'eq', 'order', 'limit']) b[m] = () => b;
    return b as unknown as ReturnType<PersonalizeDb['from']>;
  } };
}

function world(claimed: ClaimedMail[], over: Partial<Deps> = {}) {
  const w = { batches: [] as MailMessage[][], finished: { sent: [] as string[], failed: [] as string[], skipped: [] as string[] }, logged: [] as Record<string, unknown>[], claims: 0 };
  const deps: Deps = {
    cronSecret: SECRET,
    mailConfigured: () => true,
    siteConfig: () => Promise.resolve({
      siteUrl: 'https://ex.se', siteName: 'Ex', siteDomain: 'ex.se', senderName: 'Ex', senderEmail: 'no@ex.test', from: 'Ex <no@ex.test>',
      contactEmail: 'hej@ex.test', discordInviteUrl: '', defaultLanguage: 'sv',
    } as unknown as Awaited<ReturnType<Deps['siteConfig']>>),
    claim: () => { w.claims++; return Promise.resolve(claimed); },
    finish: (s, f, k) => { w.finished.sent.push(...s); w.finished.failed.push(...f); w.finished.skipped.push(...k); return Promise.resolve(); },
    templates: () => Promise.resolve([template]),
    events: () => Promise.resolve([{ id: 'e1', title: 'Träff', title_en: 'Meetup', location_url: null }]),
    courseLanguages: () => Promise.resolve(new Map([['c1', 'sv']])),
    filterConsent: (_c, m) => Promise.resolve(m),
    personalizeDb: fakeDb({ profiles: claimed.map((m) => ({ id: m.user_id, name: `Namn${m.user_id} Efter`, preferred_language: m.preferred_language })), courses: [{ title: 'K', slug: 'k' }] }),
    sendBatch: (m): Promise<MailResult> => { w.batches.push(m); return Promise.resolve({ ok: true, status: 200, bodyText: '', items: m.map(() => ({ ok: true })) }); },
    logSent: (r) => { w.logged.push(r as unknown as Record<string, unknown>); return Promise.resolve(); },
    ...over,
  };
  return { w, deps };
}

Deno.test('wrong, missing or unset secret: 401 and nothing is reserved', async () => {
  for (const [auth, secret] of [['Bearer nope', SECRET], ['', SECRET], ['Bearer ', '']]) {
    const { w, deps } = world([mail(1)], { cronSecret: secret });
    assertEquals((await handleAutomations(req(auth), deps)).status, 401);
    assertEquals(w.claims, 0);
  }
});

Deno.test('mail not configured: 503 before anything is reserved', async () => {
  const { w, deps } = world([mail(1)], { mailConfigured: () => false });
  assertEquals((await handleAutomations(req(), deps)).status, 503);
  assertEquals(w.claims, 0);
});

Deno.test('sends one personal mail each, with footer and unsubscribe header, and logs the run', async () => {
  const { w, deps } = world([mail(1), mail(2)]);
  const res = await handleAutomations(req(), deps);
  assertEquals(await res.json(), { sent: 2, failed: 0, skipped: 0 });
  assertEquals(w.batches[0].map((m) => [m.to, m.subject]), [['u1@ex.test', 'Hej Namnu1'], ['u2@ex.test', 'Hej Namnu2']]);
  assertStringIncludes(w.batches[0][0].html, 'tok1');
  assertStringIncludes(w.batches[0][0].headers!['List-Unsubscribe'], 'token=tok1&category=kursaktiviteter');
  assertEquals(w.finished.sent, ['l1', 'l2']);
  assertEquals([w.logged[0].recipient_type, w.logged[0].succeeded, w.logged[0].course_id], ['course', 2, 'c1']);
});

Deno.test('those who said no are skipped, and practical info has no unsubscribe header', async () => {
  const { w, deps } = world([mail(1), mail(2)], { filterConsent: (_c, m) => Promise.resolve(m.slice(1)), templates: () => Promise.resolve([{ ...template, email_type: 'kursinfo' }]) });
  await handleAutomations(req(), deps);
  assertEquals(w.finished, { sent: ['l2'], failed: [], skipped: ['l1'] });
  assertEquals(w.batches.flat().map((m) => m.to), ['u2@ex.test']);
  assertEquals(w.batches[0][0].headers, undefined);
});

Deno.test('a refused mail is marked failed, the others sent', async () => {
  const { w, deps } = world([mail(1), mail(2)], { sendBatch: (m) => Promise.resolve({ ok: true, status: 200, bodyText: '', items: m.map((_, i) => (i ? { ok: true } : { ok: false, error: 'bad' })) }) });
  await handleAutomations(req(), deps);
  assertEquals(w.finished, { sent: ['l2'], failed: ['l1'], skipped: [] });
});

Deno.test('lost connection during the send: neither sent nor failed, so it is never repeated', async () => {
  const { w, deps } = world([mail(1)], { sendBatch: () => Promise.reject(new TypeError('network')) });
  assertEquals((await handleAutomations(req(), deps)).status, 200);
  assertEquals(w.finished, { sent: [], failed: [], skipped: [] });
  assertEquals(w.logged[0].failed, 1);
});

Deno.test('an error before the send releases what was reserved', async () => {
  const { w, deps } = world([mail(1), mail(2)], { filterConsent: () => Promise.reject(new Error('db down')) });
  assertEquals((await handleAutomations(req(), deps)).status, 500);
  assertEquals(w.finished.failed, ['l1', 'l2']);
  assertEquals(w.batches.length, 0);
});

Deno.test('an empty template sends nothing', async () => {
  const { w, deps } = world([mail(1)], { templates: () => Promise.resolve([{ ...template, html: ' ' }]) });
  await handleAutomations(req(), deps);
  assertEquals([w.batches.length, w.finished.failed], [0, ['l1']]);
});

Deno.test('before an event: title, start and link in the recipient\'s language', async () => {
  const at = { trigger_type: 'before_event' as const, ref_id: 'e1', starts_at: '2027-01-15T18:00:00Z' };
  const { w, deps } = world([mail(1, at), mail(2, { ...at, preferred_language: 'en' })], {
    templates: () => Promise.resolve([{ ...template, subject: '{{event_title}}', subject_en: '{{event_title}}!', html: '{{event_start}} {{event_url}}', html_en: 'EN {{event_start}}' }]),
  });
  await handleAutomations(req(), deps);
  const [sv, en] = w.batches.flat();
  assertEquals([sv.subject, en.subject], ['Träff', 'Meetup!']);
  assertStringIncludes(sv.html, 'januari 2027 19:00 https://ex.se/');
  assertStringIncludes(en.html, 'January 2027');
  assertEquals([w.logged[0].recipient_type, w.logged[0].course_id], ['event', null]);
});

Deno.test('different courses are separate groups, and large groups are sent in batches of 50', async () => {
  const many = Array.from({ length: 60 }, (_, i) => mail(i));
  const { w, deps } = world([...many, mail(99, { ref_id: 'c2' })]);
  await handleAutomations(req(), deps);
  assertEquals(w.batches.map((b) => b.length), [50, 10, 1]);
  assertEquals(w.logged.length, 2);
});
