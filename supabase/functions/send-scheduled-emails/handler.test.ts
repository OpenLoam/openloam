// Deno test: deno test --allow-env supabase/functions/send-scheduled-emails/
import { assertEquals } from 'jsr:@std/assert@1';
import { handleScheduled, TIME_BUDGET_MS, type Claimed, type Deps, type MailingOutcome, type ScheduledRow } from './handler.ts';

const ROW: ScheduledRow = {
  id: 'm1', subject: 'S', html: '<p>x</p>', subject_en: '', html_en: '', recipient_type: 'course',
  course_id: 'c1', campaign_id: null, from_name: 'A', from_email: 'a@x.test', email_type: 'kursinfo',
};

function setup(queue: Claimed[][], over: Partial<Deps> = {}) {
  const log: string[] = [];
  const outcomes: Record<string, MailingOutcome> = {};
  const deps: Deps = {
    cronSecret: 'hemlig',
    mailConfigured: () => true,
    claim: () => { log.push('claim'); return Promise.resolve(queue.shift() ?? []); },
    mailing: (id) => Promise.resolve({ ...ROW, id }),
    sendMailing: (m) => { log.push(`mailing:${m.recipientType}:${m.courseId}`); return Promise.resolve({ succeeded: 2, failed: 0, total: 2, mailError: null }); },
    finishMailing: (id, o) => { outcomes[id] = o; return Promise.resolve(); },
    sendCampaign: (id) => { log.push(`campaign:${id}`); return Promise.resolve(); },
    failCampaign: (id) => { log.push(`failed:${id}`); return Promise.resolve(); },
    ...over,
  };
  const run = async (token = 'hemlig') => {
    const res = await handleScheduled(new Request('https://f.test/', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }), deps);
    return { status: res.status, body: await res.json() };
  };
  return { log, outcomes, run };
}
const m = (id: string): Claimed => ({ kind: 'mailing', id });
const c = (id: string): Claimed => ({ kind: 'campaign', id });

Deno.test('wrong or missing secret ⇒ 401, no mail key ⇒ 503; nothing is reserved', async () => {
  const a = setup([[m('m1')]]);
  assertEquals((await a.run('fel')).status, 401);
  assertEquals((await setup([[m('m1')]], { cronSecret: '' }).run('')).status, 401);
  const b = setup([[m('m1')]], { mailConfigured: () => false });
  assertEquals((await b.run()).status, 503);
  assertEquals([...a.log, ...b.log], []);
});

Deno.test('sends mailings and campaign emails until nothing is due', async () => {
  const s = setup([[m('m1'), c('e1')], [c('e2')]]);
  assertEquals((await s.run()).body, { sent: 3, failed: 0 });
  assertEquals(s.log, ['claim', 'mailing:course:c1', 'campaign:e1', 'claim', 'campaign:e2', 'claim']);
  assertEquals(s.outcomes.m1, { status: 'sent', succeeded: 2, failed: 0, error: null });
});

Deno.test('an error stops only that email', async () => {
  const s = setup([[m('m1'), c('e1')], [c('e2')]], {
    sendMailing: () => Promise.reject(new Error('boom')),
    sendCampaign: (id) => id === 'e1' ? Promise.reject(new Error('boom')) : Promise.resolve(),
  });
  assertEquals((await s.run()).body, { sent: 1, failed: 2 });
  assertEquals(s.outcomes.m1, { status: 'failed', succeeded: 0, failed: 0, error: 'boom' });
  assertEquals(s.log.filter((l) => l.startsWith('failed')), ['failed:e1']);
});

Deno.test('nobody to send to is reported, not shown as sent', async () => {
  const s = setup([[m('m1')]], { sendMailing: () => Promise.resolve({ succeeded: 0, failed: 0, total: 0, mailError: null, error: 'x' }) });
  await s.run();
  assertEquals(s.outcomes.m1, { status: 'failed', succeeded: 0, failed: 0, error: 'no_recipients' });
});

Deno.test('reserves nothing new once the time is up', async () => {
  let t = 0;
  const s = setup([[c('e1')], [c('e2')]], { now: () => t, sendCampaign: () => { t += TIME_BUDGET_MS; return Promise.resolve(); } });
  assertEquals((await s.run()).body, { sent: 1, failed: 0 });
});
