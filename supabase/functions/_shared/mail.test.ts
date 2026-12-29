// Deno test: deno test --allow-env supabase/functions/_shared/mail.test.ts
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  countBatch, getMailProvider, mailConfigured, mailProviderName, parseSender, senderMissing, sendBatch, sendMail,
} from './mail.ts';

const RESEND_HOST = 'https://' + ['api', 'resend', 'com'].join('.');
type Call = { url: string; init: RequestInit };

function mockFetch(responder: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = ((url: string, init: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return Promise.resolve(responder(call));
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

function withEnv(env: Record<string, string | undefined>, fn: () => Promise<void>) {
  return async () => {
    const prev: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(env)) {
      prev[k] = Deno.env.get(k);
      if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v);
    }
    try { await fn(); } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v);
      }
    }
  };
}

Deno.test('sendMail posts to /emails with a bearer key and the right fields', withEnv(
  { MAIL_PROVIDER: undefined, RESEND_API_KEY: 'key123' }, async () => {
    const m = mockFetch(() => new Response('{"id":"abc"}', { status: 200 }));
    try {
      const res = await sendMail({
        from: 'A <a@x.test>', to: 'b@x.test', subject: 'Hej', html: '<p>hi</p>',
        text: 'hi', replyTo: 'r@x.test',
        headers: { 'List-Unsubscribe': '<https://x.se/u>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      });
      assertEquals(m.calls.length, 1);
      assertEquals(m.calls[0].url, RESEND_HOST + '/emails');
      assertEquals(m.calls[0].init.method, 'POST');
      const h = m.calls[0].init.headers as Record<string, string>;
      assertEquals(h.Authorization, 'Bearer key123');
      assertEquals(h['Content-Type'], 'application/json');
      assertEquals(JSON.parse(m.calls[0].init.body as string), {
        from: 'A <a@x.test>', to: 'b@x.test', subject: 'Hej', html: '<p>hi</p>',
        text: 'hi', reply_to: 'r@x.test',
        headers: { 'List-Unsubscribe': '<https://x.se/u>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      });
      assertEquals(res.ok, true);
      assertEquals(res.status, 200);
      assertEquals(res.data, { id: 'abc' });
    } finally { m.restore(); }
  }));

Deno.test('sendMail omits optional fields and keeps to as an array', withEnv(
  { RESEND_API_KEY: 'k' }, async () => {
    const m = mockFetch(() => new Response('{}', { status: 200 }));
    try {
      await sendMail({ from: 'a@x.test', to: ['b@x.test'], subject: 's', html: 'h' });
      assertEquals(JSON.parse(m.calls[0].init.body as string), {
        from: 'a@x.test', to: ['b@x.test'], subject: 's', html: 'h',
      });
    } finally { m.restore(); }
  }));

Deno.test('sendMail sends an empty key if RESEND_API_KEY is missing (as before)', withEnv(
  { RESEND_API_KEY: undefined }, async () => {
    const m = mockFetch(() => new Response('{"message":"unauthorized"}', { status: 401 }));
    try {
      const res = await sendMail({ from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' });
      assertEquals((m.calls[0].init.headers as Record<string, string>).Authorization, 'Bearer ');
      assertEquals(res.ok, false);
    } finally { m.restore(); }
  }));

Deno.test('sendMail does not throw on HTTP errors but returns status and bodyText', withEnv(
  { RESEND_API_KEY: 'k' }, async () => {
    const m = mockFetch(() => new Response('not json', { status: 422 }));
    try {
      const res = await sendMail({ from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' });
      assertEquals(res.ok, false);
      assertEquals(res.status, 422);
      assertEquals(res.bodyText, 'not json');
      assertEquals(res.data, undefined);
    } finally { m.restore(); }
  }));

Deno.test('sendMail propagates network errors as exceptions', withEnv(
  { RESEND_API_KEY: 'k' }, async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new TypeError('network down'))) as typeof fetch;
    try {
      await assertRejects(
        () => sendMail({ from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' }),
        TypeError, 'network down',
      );
    } finally { globalThis.fetch = original; }
  }));

Deno.test('sendBatch posts an array to /emails/batch with per-mail headers', withEnv(
  { RESEND_API_KEY: 'k' }, async () => {
    const m = mockFetch(() => new Response('{"data":[{"id":"1"},{"id":"2"}]}', { status: 200 }));
    try {
      const res = await sendBatch([
        { from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h', headers: { 'List-Unsubscribe': '<u1>' } },
        { from: 'a@x.test', to: 'c@x.test', subject: 's', html: 'h' },
      ]);
      assertEquals(m.calls[0].url, RESEND_HOST + '/emails/batch');
      assertEquals(JSON.parse(m.calls[0].init.body as string), [
        { from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h', headers: { 'List-Unsubscribe': '<u1>' } },
        { from: 'a@x.test', to: 'c@x.test', subject: 's', html: 'h' },
      ]);
      assertEquals(res.ok, true);
      assertEquals(res.data, { data: [{ id: '1' }, { id: '2' }] });
    } finally { m.restore(); }
  }));

Deno.test('sendBatch returns HTTP errors without throwing', withEnv(
  { RESEND_API_KEY: 'k' }, async () => {
    const m = mockFetch(() => new Response('{"message":"bad"}', { status: 500 }));
    try {
      const res = await sendBatch([{ from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' }]);
      assertEquals(res.ok, false);
      assertEquals(res.status, 500);
      assertEquals(res.bodyText, '{"message":"bad"}');
    } finally { m.restore(); }
  }));

Deno.test('unknown MAIL_PROVIDER gives a clear error and no call', withEnv(
  { MAIL_PROVIDER: 'nonexistent' }, async () => {
    const m = mockFetch(() => new Response('{}'));
    try {
      await assertRejects(
        () => sendMail({ from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' }),
        Error, 'Okänd MAIL_PROVIDER',
      );
      await assertRejects(() => sendBatch([]), Error, 'Okänd MAIL_PROVIDER');
      assertEquals(m.calls.length, 0);
    } finally { m.restore(); }
  }));

Deno.test('MAIL_PROVIDER=resend (upper case/whitespace) is accepted', withEnv(
  { MAIL_PROVIDER: ' Resend ', RESEND_API_KEY: 'k' }, async () => {
    const m = mockFetch(() => new Response('{}', { status: 200 }));
    try {
      const res = await sendMail({ from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' });
      assertEquals(res.ok, true);
    } finally { m.restore(); }
  }));

Deno.test('senderMissing: empty address or Name <> counts as missing', () => {
  assertEquals(senderMissing(undefined), false);
  assertEquals(senderMissing('Namn <a@b.test>'), false);
  for (const bad of ['', '  ', 'Namn <>']) assertEquals(senderMissing(bad), true, bad);
});

Deno.test('sendMail/sendBatch: missing sender gives ok:false without fetch or throw', async () => {
  const m = mockFetch(() => new Response('{}'));
  const origErr = console.error;
  console.error = () => {};
  try {
    const r1 = await sendMail({ from: '', to: 'x@y.test', subject: 's', html: 'h' });
    assertEquals(r1.ok, false);
    assertEquals(r1.bodyText.includes('sender_email'), true);
    const r2 = await sendBatch([{ from: 'Namn <>', to: 'x@y.test', subject: 's', html: 'h' }]);
    assertEquals(r2.ok, false);
    assertEquals(m.calls.length, 0);
  } finally { console.error = origErr; m.restore(); }
});

// ── Demo mode ───────────────────────────────────────────────────────────

Deno.test('DEMO_MODE=true: sendMail never calls the provider and gives ok', withEnv(
  { DEMO_MODE: 'true', RESEND_API_KEY: 'k' }, async () => {
    const m = mockFetch(() => new Response('{}', { status: 200 }));
    try {
      const res = await sendMail({ from: 'A <a@x.test>', to: 'b@x.test', subject: 'Hej', html: 'h' });
      assertEquals(m.calls.length, 0);
      assertEquals(res.ok, true);
      assertEquals(res.status, 200);
    } finally { m.restore(); }
  }));

Deno.test('DEMO_MODE=true: sendBatch gives one entry per mail and no call', withEnv(
  { DEMO_MODE: 'true' }, async () => {
    const m = mockFetch(() => new Response('{}', { status: 200 }));
    try {
      const msg = { from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' };
      const res = await sendBatch([msg, msg, msg]);
      assertEquals(m.calls.length, 0);
      assertEquals(res.ok, true);
      const parsed = JSON.parse(res.bodyText);
      assertEquals(Array.isArray(parsed) && parsed.length === 3 && parsed.every((r: { error?: string }) => !r.error), true);
    } finally { m.restore(); }
  }));

Deno.test('DEMO_MODE=false or missing: sending happens as usual', withEnv(
  { DEMO_MODE: 'false', RESEND_API_KEY: 'k' }, async () => {
    const m = mockFetch(() => new Response('{"id":"abc"}', { status: 200 }));
    try {
      await sendMail({ from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' });
      assertEquals(m.calls.length, 1);
      Deno.env.delete('DEMO_MODE');
      await sendBatch([{ from: 'a@x.test', to: 'b@x.test', subject: 's', html: 'h' }]);
      assertEquals(m.calls.length, 2);
    } finally { m.restore(); }
  }));

Deno.test('mailProviderName and requiredEnv name the chosen provider and its key', withEnv(
  { MAIL_PROVIDER: ' Resend ' }, async () => {
    assertEquals(mailProviderName(), 'resend');
    assertEquals(getMailProvider().requiredEnv, ['RESEND_API_KEY']);
  }));

Deno.test('mailProviderName defaults to resend without MAIL_PROVIDER', withEnv(
  { MAIL_PROVIDER: undefined }, async () => {
    assertEquals(mailProviderName(), 'resend');
  }));

// ── Result per mail ─────────────────────────────────────────────────────

const RESEND_ENV = { MAIL_PROVIDER: undefined, DEMO_MODE: undefined, RESEND_API_KEY: 'k' };
const msg = (to: string, extra = {}) => ({ from: 'A <a@x.test>', to, subject: `s-${to}`, html: `h-${to}`, ...extra });

Deno.test('Resend batch: items per mail from an array or { data }, unreadable counts as sent', withEnv(RESEND_ENV, async () => {
  const cases: [string, unknown][] = [
    ['[{"id":"1"},{"error":"bad"}]', [{ ok: true, id: '1' }, { ok: false, error: 'bad' }]],
    ['{"data":[{"id":"1"},{"error":{"message":"bad"}}]}', [{ ok: true, id: '1' }, { ok: false, error: 'bad' }]],
    ['{"data":[]}', [{ ok: true }, { ok: true }]],
    ['not json', [{ ok: true }, { ok: true }]],
    ['null', [{ ok: true }, { ok: true }]],
  ];
  for (const [body, items] of cases) {
    const m = mockFetch(() => new Response(body, { status: 200 }));
    try {
      const res = await sendBatch([msg('b'), msg('c')]);
      assertEquals(res.items, items as typeof res.items, body);
      assertEquals(res.bodyText, body);
    } finally { m.restore(); }
  }
}));

Deno.test('Resend batch: an HTTP error fails every mail with the provider message', withEnv(RESEND_ENV, async () => {
  const m = mockFetch(() => new Response('{"message":"quota"}', { status: 429 }));
  try {
    const res = await sendBatch([msg('b'), msg('c')]);
    assertEquals(m.calls.length, 1);
    assertEquals(countBatch(res, 2), { succeeded: 0, failed: 2, error: 'quota' });
  } finally { m.restore(); }
}));

Deno.test('countBatch: a result without items counts as all or nothing', () => {
  assertEquals(countBatch({ ok: true, status: 200, bodyText: '' }, 3), { succeeded: 3, failed: 0, error: null });
  assertEquals(countBatch({ ok: false, status: 0, bodyText: 'no sender' }, 3), { succeeded: 0, failed: 3, error: 'no sender' });
});

Deno.test('mailConfigured follows the chosen provider and demo mode', withEnv(
  { MAIL_PROVIDER: undefined, DEMO_MODE: undefined, RESEND_API_KEY: undefined, BREVO_API_KEY: 'b' }, () => {
    assertEquals(mailConfigured(), false);
    Deno.env.set('MAIL_PROVIDER', 'brevo');
    assertEquals(mailConfigured(), true);
    Deno.env.set('BREVO_API_KEY', ' ');
    assertEquals(mailConfigured(), false);
    Deno.env.set('DEMO_MODE', 'true');
    assertEquals(mailConfigured(), true);
    return Promise.resolve();
  }));

// ── Brevo ───────────────────────────────────────────────────────────────

const BREVO_ENV = { MAIL_PROVIDER: 'brevo', DEMO_MODE: undefined, BREVO_API_KEY: 'bkey' };
const BREVO_ENDPOINT = 'https://' + ['api', 'brevo', 'com'].join('.') + '/v3/smtp/email';
const sentBody = (call: Call) => JSON.parse(call.init.body as string);
const unsub = { headers: { 'List-Unsubscribe': '<https://x.se/u>' } };

Deno.test('parseSender splits name and address, also without a name', () => {
  assertEquals(parseSender('Anna Ek <a@x.test>'), { name: 'Anna Ek', email: 'a@x.test' });
  assertEquals(parseSender('"Ek, Anna" < a@x.test >'), { name: 'Ek, Anna', email: 'a@x.test' });
  assertEquals(parseSender('<a@x.test>'), { email: 'a@x.test' });
  assertEquals(parseSender(' a@x.test '), { email: 'a@x.test' });
  assertEquals(parseSender(`${'n'.repeat(90)} <a@x.test>`).name?.length, 70);
});

Deno.test('Brevo send: endpoint, key header and field mapping', withEnv(BREVO_ENV, async () => {
  const m = mockFetch(() => new Response('{"messageId":"<1@b>"}', { status: 201 }));
  try {
    const res = await sendMail(msg('b@x.test', { text: 't', replyTo: 'r@x.test', ...unsub }));
    assertEquals(m.calls[0].url, BREVO_ENDPOINT);
    assertEquals((m.calls[0].init.headers as Record<string, string>)['api-key'], 'bkey');
    assertEquals(sentBody(m.calls[0]), {
      sender: { name: 'A', email: 'a@x.test' }, to: [{ email: 'b@x.test' }], subject: 's-b@x.test', htmlContent: 'h-b@x.test',
      textContent: 't', replyTo: { email: 'r@x.test' }, headers: unsub.headers,
    });
    assertEquals([res.ok, res.status], [true, 201]);
    await sendMail({ ...msg('x'), to: ['b@x.test', 'c@x.test'] });
    assertEquals(sentBody(m.calls[1]).to, [{ email: 'b@x.test' }, { email: 'c@x.test' }]);
  } finally { m.restore(); }
}));

Deno.test('Brevo batch without headers: one call, a separate version per recipient', withEnv(BREVO_ENV, async () => {
  const m = mockFetch(() => new Response('{"messageIds":["1","2"]}', { status: 201 }));
  try {
    const res = await sendBatch([msg('b', { replyTo: 'r@x.test', text: 't' }), msg('c')]);
    assertEquals(m.calls.length, 1);
    assertEquals(sentBody(m.calls[0]), {
      sender: { name: 'A', email: 'a@x.test' }, subject: 's-b', htmlContent: 'h-b',
      messageVersions: [
        { to: [{ email: 'b' }], subject: 's-b', htmlContent: 'h-b', textContent: 't', replyTo: { email: 'r@x.test' } },
        { to: [{ email: 'c' }], subject: 's-c', htmlContent: 'h-c' },
      ],
    });
    assertEquals(res.items, [{ ok: true, id: '1' }, { ok: true, id: '2' }]);
  } finally { m.restore(); }
}));

Deno.test('Brevo batch with headers: one call per mail, at most five at a time, results in order', withEnv(BREVO_ENV, async () => {
  let active = 0, peak = 0;
  const m = mockFetch(async (call) => {
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, 1));
    active--;
    const to = sentBody(call).to[0].email;
    return to === 'm3'
      ? new Response('{"code":"invalid_parameter","message":"bad address"}', { status: 400 })
      : new Response(JSON.stringify({ messageId: to }), { status: 201 });
  });
  try {
    const res = await sendBatch(Array.from({ length: 12 }, (_, i) => msg(`m${i}`, unsub)));
    assertEquals(m.calls.length, 12);
    assertEquals(peak, 5);
    assertEquals(sentBody(m.calls[0]).headers, unsub.headers);
    assertEquals(res.ok, true);
    assertEquals(res.items?.[3], { ok: false, error: 'bad address' });
    assertEquals(res.items?.[11], { ok: true, id: 'm11' });
    assertEquals(countBatch(res, 12), { succeeded: 11, failed: 1, error: 'bad address' });
  } finally { m.restore(); }
}));

Deno.test('Brevo batch with different senders is sent one by one', withEnv(BREVO_ENV, async () => {
  const m = mockFetch(() => new Response('{"messageId":"1"}', { status: 201 }));
  try {
    await sendBatch([msg('b'), msg('c', { from: 'B <b@x.test>' })]);
    assertEquals(m.calls.map((c) => sentBody(c).sender.email), ['a@x.test', 'b@x.test']);
  } finally { m.restore(); }
}));

Deno.test('Brevo out of credits: ok:false with bodyText, and the rest of the batch is not tried', withEnv(BREVO_ENV, async () => {
  const body = '{"code":"not_enough_credits","message":"no credits"}';
  const m = mockFetch(() => new Response(body, { status: 400 }));
  try {
    const single = await sendMail(msg('b'));
    assertEquals([single.ok, single.status, single.bodyText], [false, 400, body]);
    const each = await sendBatch(Array.from({ length: 30 }, (_, i) => msg(`m${i}`, unsub)));
    assertEquals(m.calls.length <= 1 + 5, true);
    assertEquals(each.ok, false);
    assertEquals(countBatch(each, 30), { succeeded: 0, failed: 30, error: 'no credits' });
    const versions = await sendBatch([msg('b'), msg('c')]);
    assertEquals(countBatch(versions, 2), { succeeded: 0, failed: 2, error: 'no credits' });
  } finally { m.restore(); }
}));

Deno.test('Brevo 429: waits for the reset and retries, but not when the wait is too long', withEnv(BREVO_ENV, async () => {
  let reset = '0', limited = 1;
  const m = mockFetch(() => limited-- > 0
    ? new Response('{}', { status: 429, headers: { 'x-sib-ratelimit-reset': reset } })
    : new Response('{"messageId":"1"}', { status: 201 }));
  try {
    assertEquals((await sendMail(msg('b'))).ok, true);
    assertEquals(m.calls.length, 2);
    reset = '3600'; limited = 1;
    assertEquals((await sendMail(msg('b'))).status, 429);
    assertEquals(m.calls.length, 3);
    reset = '0'; limited = 99;
    assertEquals((await sendMail(msg('b'))).status, 429);
    assertEquals(m.calls.length, 6);
  } finally { m.restore(); }
}));

Deno.test('Brevo network error: thrown if nothing was sent, otherwise only that mail fails', withEnv(BREVO_ENV, async () => {
  let failAll = true;
  const m = mockFetch((call) => {
    if (failAll || sentBody(call).to[0].email === 'c') throw new TypeError('network down');
    return new Response('{"messageId":"1"}', { status: 201 });
  });
  try {
    await assertRejects(() => sendMail(msg('b')), TypeError, 'network down');
    await assertRejects(() => sendBatch([msg('b', unsub), msg('c', unsub)]), TypeError, 'network down');
    failAll = false;
    const res = await sendBatch([msg('b', unsub), msg('c', unsub)]);
    assertEquals(res.items?.map((i) => i.ok), [true, false]);
  } finally { m.restore(); }
}));
