// Deno test: deno test --allow-env supabase/functions/send-participant-email/
import { assertEquals, assertFalse, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  CATEGORY, handleSendParticipantEmail, INSTRUCTOR_DAILY_RECIPIENTS, MAX_RECIPIENTS, textToHtml,
  type Deps, type Recipient,
} from './handler.ts';
import type { AuthzResult } from '../_shared/authz.ts';
import type { SiteConfig } from '../_shared/config.ts';
import type { MailMessage, MailResult } from '../_shared/mail.ts';

const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const CALLER = 'a0000000-0000-4000-8000-000000000001';
const uid = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const cfg = {
  siteUrl: 'https://kurs.example', siteDomain: 'kurs.example', siteName: 'S', ownerName: 'O', ownerAddress: '', ownerOrgNr: '', ownerVatNr: '', logoUrl: '',
  bookingUrl: '', senderEmail: 'hej@kurs.example', senderName: 'Sajten', contactEmail: 'hej@kurs.example',
  discordBotName: '', discordInviteUrl: '', discordVoiceUrl: '', from: 'Sajten <hej@kurs.example>', defaultLanguage: 'sv',
} satisfies SiteConfig;

const admin: AuthzResult = { ok: true, userId: CALLER, email: null, isAdmin: true, isInstructor: false };
const instructor: AuthzResult = { ok: true, userId: CALLER, email: null, isAdmin: false, isInstructor: true };

interface World { deps: Deps; batches: MailMessage[][]; logged: { sentBy: string; succeeded: number; failed: number; html: string }[]; asked: string[][] }

function world(over: Partial<Deps> & { active?: string[]; optedOut?: string[]; used?: number } = {}): World {
  const w: World = { batches: [], logged: [], asked: [], deps: null as unknown as Deps };
  const active = new Set(over.active ?? [uid(1), uid(2)]);
  const optedOut = new Set(over.optedOut ?? []);
  w.deps = {
    authorize: async () => admin,
    course: async () => ({ title: 'Kurs <A>', language: 'sv' }),
    activeRecipients: async (_c, ids) => {
      w.asked.push(ids);
      return ids.filter((id) => active.has(id)).map((id): Recipient => ({ user_id: id, email: `${id}@ex.test`, unsubscribe_token: `tok-${id}` }));
    },
    filterConsent: async (rs) => rs.filter((r) => !optedOut.has(r.user_id)),
    recipientsLast24h: async () => over.used ?? 0,
    callerEmail: async () => 'utbildare@ex.test',
    siteConfig: async () => cfg,
    mailConfigured: () => true,
    sendBatch: async (msgs) => { w.batches.push(msgs); return { ok: true, status: 200, bodyText: JSON.stringify(msgs.map(() => ({ id: 'x' }))) }; },
    logSent: async (e) => { w.logged.push(e); },
    ...over,
  };
  return w;
}

const body = (extra: Record<string, unknown> = {}) => ({ courseId: COURSE, userIds: [uid(1), uid(2)], subject: 'Hej', text: 'Rad ett\nrad två\n\nNytt <b>stycke</b>', ...extra });

Deno.test('invalid input gives 400', async () => {
  const w = world();
  for (const b of [null, body({ courseId: 'x' }), body({ userIds: [] }), body({ userIds: ['inte-uuid'] }), body({ subject: '' }),
    body({ subject: 'a\r\nBcc: x@y' }), body({ subject: 'x'.repeat(201) }), body({ text: '  ' })]) {
    const r = await handleSendParticipantEmail(b, w.deps);
    assertEquals(r.status, 400);
  }
  const many = Array.from({ length: MAX_RECIPIENTS + 1 }, (_, i) => uid(i + 1));
  assertEquals((await handleSendParticipantEmail(body({ userIds: many }), w.deps)).body, { error: 'too_many', max: MAX_RECIPIENTS });
  assertEquals(w.batches.length, 0);
});

Deno.test('authorization: without a session 401, another course 403, nothing is sent', async () => {
  const w1 = world({ authorize: async () => ({ ok: false, reason: 'no_token' }) });
  assertEquals((await handleSendParticipantEmail(body(), w1.deps)).status, 401);
  const w2 = world({ authorize: async () => ({ ok: false, reason: 'forbidden' }) });
  assertEquals((await handleSendParticipantEmail(body(), w2.deps)).status, 403);
  assertEquals(w1.batches.length + w2.batches.length, 0);
  assertEquals(w2.asked.length, 0);
});

Deno.test('only active participants in the course and those who have not unsubscribed get the mail', async () => {
  const w = world({ active: [uid(1), uid(2), uid(3)], optedOut: [uid(2)] });
  const r = await handleSendParticipantEmail(body({ userIds: [uid(1), uid(2), uid(3), uid(4), uid(1)] }), w.deps);
  assertEquals(r.status, 200);
  assertEquals(r.body, { sent: 2, failed: 0, skippedInactive: 1, skippedOptOut: 1 });
  assertEquals(w.asked[0], [uid(1), uid(2), uid(3), uid(4)]); // duplicates removed
  const to = w.batches.flat().map((m) => m.to);
  assertEquals(to, [`${uid(1)}@ex.test`, `${uid(3)}@ex.test`]);
});

Deno.test('the mail: the text is escaped, unsubscribe for course activities, no Reply-To for admin', async () => {
  const w = world();
  await handleSendParticipantEmail(body(), w.deps);
  const m = w.batches[0][0];
  assertEquals(m.subject, 'Hej');
  assertEquals(m.from, cfg.from);
  assertStringIncludes(m.html, 'Kurs &lt;A&gt;');
  assertStringIncludes(m.html, 'Nytt &lt;b&gt;stycke&lt;/b&gt;');
  assertFalse(m.html.includes('<b>stycke'));
  assertStringIncludes(m.html, `category=${CATEGORY}`);
  assertStringIncludes(m.html, `token=tok-${uid(1)}`);
  assertEquals(m.headers?.['List-Unsubscribe'], `<https://kurs.example/avregistrering?token=tok-${uid(1)}&category=${CATEGORY}>`);
  assertEquals(m.replyTo, undefined);
  assertEquals(w.logged[0].sentBy, CALLER);
  assertFalse(w.logged[0].html.includes('avregistrering')); // the log without a personal footer
});

Deno.test('instructor: Reply-To to their own address and daily limit in recipients', async () => {
  const w = world({ authorize: async () => instructor });
  await handleSendParticipantEmail(body(), w.deps);
  assertEquals(w.batches[0][0].replyTo, 'utbildare@ex.test');

  const full = world({ authorize: async () => instructor, used: INSTRUCTOR_DAILY_RECIPIENTS - 1 });
  const r = await handleSendParticipantEmail(body(), full.deps);
  assertEquals(r.status, 429);
  assertEquals(r.body, { error: 'daily_limit', remaining: 1 });
  assertEquals(full.batches.length, 0);

  const adminFull = world({ used: 10_000 });
  assertEquals((await handleSendParticipantEmail(body(), adminFull.deps)).status, 200);
});

Deno.test('English course gives an English footer', async () => {
  const w = world({ course: async () => ({ title: 'Course', language: 'en' }) });
  await handleSendParticipantEmail(body(), w.deps);
  assertStringIncludes(w.batches[0][0].html, 'Unsubscribe from this email type');
});

Deno.test('no recipient left: nothing is sent, nothing is logged', async () => {
  const w = world({ active: [] });
  const r = await handleSendParticipantEmail(body(), w.deps);
  assertEquals(r.body, { sent: 0, failed: 0, skippedInactive: 2, skippedOptOut: 0 });
  assertEquals(w.batches.length + w.logged.length, 0);
});

Deno.test('missing SITE_URL gives 503, unknown course 404', async () => {
  const w = world({ siteConfig: async () => { throw new Error('SITE_URL saknas'); } });
  assertEquals((await handleSendParticipantEmail(body(), w.deps)).body, { error: 'site_url_missing' });
  const w2 = world({ course: async () => null });
  assertEquals((await handleSendParticipantEmail(body(), w2.deps)).status, 404);
});

Deno.test('batches of 50 and failed ones are counted', async () => {
  const ids = Array.from({ length: 120 }, (_, i) => uid(i + 1));
  let call = 0;
  const w = world({
    active: ids,
    sendBatch: async (msgs): Promise<MailResult> => {
      call++;
      if (call === 2) return { ok: false, status: 500, bodyText: 'fel' };
      if (call === 3) throw new Error('nät');
      return { ok: true, status: 200, bodyText: '', items: msgs.map((_, i) => (i === 0 ? { ok: false, error: 'bad' } : { ok: true })) };
    },
  });
  const r = await handleSendParticipantEmail(body({ userIds: ids }), w.deps);
  assertEquals(r.body, { sent: 49, failed: 71, skippedInactive: 0, skippedOptOut: 0 });
  assertEquals(w.logged[0].succeeded + w.logged[0].failed, 120);
});

Deno.test('textToHtml escapes and makes paragraphs', () => {
  assertEquals(textToHtml('a\r\nb\n\n\nc'), '<p style="margin:0 0 16px 0;line-height:1.6">a<br>b</p>\n<p style="margin:0 0 16px 0;line-height:1.6">c</p>');
});

Deno.test('mail not configured: 503 after the authorization, nothing is sent or logged', async () => {
  const w = world({ mailConfigured: () => false });
  const r = await handleSendParticipantEmail(body(), w.deps);
  assertEquals(r.status, 503);
  assertEquals(r.body, { error: 'integration_not_configured', integration: 'mail' });
  assertEquals(w.batches.length + w.logged.length, 0);
  const denied = world({ mailConfigured: () => false, authorize: async () => ({ ok: false, reason: 'forbidden' }) });
  assertEquals((await handleSendParticipantEmail(body(), denied.deps)).status, 403);
});
