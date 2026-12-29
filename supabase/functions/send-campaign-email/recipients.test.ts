// Deno test: deno test --allow-env supabase/functions/send-campaign-email/
// Who gets a mailing: marketing requires an explicit yes, practical info ('info')
// goes to all the campaign's leads. Mocks PostgREST and the mail provider via fetch.
import { assertEquals } from 'jsr:@std/assert@1';

Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('SITE_URL', 'https://sajt.test');
Deno.env.set('RESEND_API_KEY', 're_test');
Deno.env.set('FROM_EMAIL', 'info@sajt.test');
const { handleSendCampaignEmail } = await import('./handler.ts');

type Pref = { user_id: string; category: string; opted_in: boolean };
type Lead = { email: string; user_id: string | null; unsubscribe_token: string; subscribed_to_newsletter: boolean; campaign_unsubscribed_at: string | null };

const PROFILES = [
  { id: 'u-ja', email: 'ja@x.test', unsubscribe_token: 't1' },
  { id: 'u-ingen', email: 'ingen@x.test', unsubscribe_token: 't2' },
  { id: 'u-nej', email: 'nej@x.test', unsubscribe_token: 't3' },
];
const PREFS: Pref[] = [
  { user_id: 'u-ja', category: 'marknadsforing', opted_in: true },
  { user_id: 'u-ja', category: 'nyheter', opted_in: true },
  { user_id: 'u-nej', category: 'marknadsforing', opted_in: false },
];
const LEADS: Lead[] = [
  { email: 'lead-ja@x.test', user_id: null, unsubscribe_token: 'l1', subscribed_to_newsletter: true, campaign_unsubscribed_at: null },
  { email: 'lead-nej@x.test', user_id: null, unsubscribe_token: 'l2', subscribed_to_newsletter: false, campaign_unsubscribed_at: null },
  { email: 'lead-avreg@x.test', user_id: null, unsubscribe_token: 'l3', subscribed_to_newsletter: true, campaign_unsubscribed_at: '2026-12-01T00:00:00Z' },
];

const val = (v: string | null) => v?.replace(/^(eq|is|in)\./, '') ?? null;

async function send(email: Record<string, unknown>) {
  const origFetch = globalThis.fetch;
  const sentTo: string[] = [];
  const mails: { to: string; subject: string; html: string }[] = [];
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const json = (b: unknown, s = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: s }));
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    const q = url.searchParams;
    if (url.host !== 'x.supabase.test') {
      const batch = JSON.parse(String(init?.body ?? '[]')) as { to: string | string[]; subject: string; html: string }[];
      for (const m of batch) { sentTo.push(...[m.to].flat()); mails.push({ ...m, to: String([m.to].flat()[0]) }); }
      return json({ data: [] });
    }
    const method = init?.method ?? 'GET';
    switch (url.pathname) {
      case '/rest/v1/campaign_emails':
        if (method !== 'GET') return json(q.get('status') ? [{ id: 'e1' }] : []);
        return json(single
          ? { id: 'e1', campaign_id: 'c1', status: 'pending', subject: 'Hej', html_body: '<p>x</p>', purpose: 'marketing', ...email }
          : []);
      case '/rest/v1/profiles': {
        const ids = q.get('id')?.replace(/^in\.\(|\)$/g, '').split(',');
        return json(PROFILES.filter((p) => !ids || ids.includes(p.id)).map((p) => ({ ...p, name: 'Åsa Berg', preferred_language: p.id === 'u-ja' ? 'en' : 'sv' })));
      }
      case '/rest/v1/email_preferences': {
        const cat = val(q.get('category')); const opt = val(q.get('opted_in'));
        return json(PREFS.filter((p) => (!cat || p.category === cat) && (!opt || String(p.opted_in) === opt)));
      }
      case '/rest/v1/campaign_leads': {
        let r = LEADS.filter((l) => l.campaign_unsubscribed_at === null);
        if (q.get('subscribed_to_newsletter')) r = r.filter((l) => String(l.subscribed_to_newsletter) === val(q.get('subscribed_to_newsletter')));
        const ids = q.get('id')?.replace(/^in\.\(|\)$/g, '').split(',');
        if (ids) r = r.filter((l) => ids.includes(l.unsubscribe_token));
        return json(r.map((l) => ({ ...l, id: l.unsubscribe_token, name: 'Lo Lead' })));
      }
      case '/rest/v1/sent_emails':
        return json(single ? { id: 's1' } : [{ id: 's1' }], 201);
      default:
        return json([]);
    }
  }) as typeof fetch;
  try {
    const res = await handleSendCampaignEmail(new Request('https://f.test/', {
      method: 'POST',
      headers: { Authorization: 'Bearer service' },
      body: JSON.stringify({ campaign_email_id: 'e1' }),
    }));
    return { status: res.status, sentTo: sentTo.sort(), mails };
  } finally {
    globalThis.fetch = origFetch;
  }
}

Deno.test('marketing to all accounts: only those who said yes (missing row = no)', async () => {
  const r = await send({ recipient_type: 'all' });
  assertEquals(r.status, 200);
  assertEquals(r.sentTo, ['ja@x.test']);
});

Deno.test('newsletter subscribers: only yes to news', async () => {
  assertEquals((await send({ recipient_type: 'newsletter' })).sentTo, ['ja@x.test']);
});

Deno.test('marketing to leads: only consenting, unsubscribed never', async () => {
  assertEquals((await send({ recipient_type: 'campaign_leads' })).sentTo, ['lead-ja@x.test']);
});

Deno.test('practical info to leads: everyone registered except unsubscribed', async () => {
  assertEquals((await send({ recipient_type: 'campaign_leads', purpose: 'info' })).sentTo, ['lead-ja@x.test', 'lead-nej@x.test']);
});

Deno.test("'info' to accounts counts as marketing", async () => {
  assertEquals((await send({ recipient_type: 'all', purpose: 'info' })).sentTo, ['ja@x.test']);
});

Deno.test('placeholders and the English version are used, per recipient', async () => {
  const email = { subject: 'Hej {{first_name}}', html_body: '<p>{{name}}</p>', subject_en: 'Hi {{first_name}}', html_body_en: '<p>EN {{name}}</p>' };
  const account = (await send({ recipient_type: 'all', ...email })).mails[0];
  assertEquals([account.subject, account.html.startsWith('<p>EN Åsa Berg</p>')], ['Hi Åsa', true]);
  const lead = (await send({ recipient_type: 'campaign_leads', ...email })).mails[0];
  assertEquals([lead.subject.endsWith('Lo'), lead.html.includes('Lo Lead')], [true, true]);
});
