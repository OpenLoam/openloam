// Deno test: deno test --allow-env supabase/functions/stripe-webhook/eventReceipt.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { decoratePaidEventMail, sendPaidEventConfirmation, type PaidEventMailDeps } from './eventReceipt.ts';
import type { SiteConfig } from '../_shared/config.ts';
import type { MailMessage } from '../_shared/mail.ts';

const cfg: SiteConfig = {
  siteUrl: 'https://kurs.example', siteDomain: 'kurs.example', siteName: 'S', ownerName: 'Firma <AB>',
  ownerAddress: 'Gatan 1', ownerOrgNr: '556000-0000', ownerVatNr: 'SE556000000001', logoUrl: '', bookingUrl: '',
  senderEmail: 'hej@kurs.example', senderName: 'Sajten', contactEmail: 'hej@kurs.example', discordBotName: '',
  discordInviteUrl: '', discordVoiceUrl: 'https://kurs.example/gemenskap', from: 'Sajten <hej@kurs.example>', defaultLanguage: 'sv',
};

const CONSENT = {
  withdrawal_consent_at: '2026-12-16T09:30:00.000Z', withdrawal_consent_version: 'v1',
  withdrawal_consent_kind: 'event', withdrawal_consent_lang: 'sv',
};

function setup(over: { event?: unknown; profile?: unknown; config?: () => Promise<SiteConfig>; sendOk?: boolean; sendThrows?: boolean } = {}) {
  const sent: MailMessage[] = [];
  const tables: Record<string, unknown> = {
    events: 'event' in over ? over.event : { title: 'Träff <1>', price_type: 'paid', price_sek: 200, location_type: 'online' },
    profiles: 'profile' in over ? over.profile : { name: 'Anna', email: 'anna@example.test', preferred_language: 'sv' },
  };
  const deps: PaidEventMailDeps = {
    db: {
      from: (t: string) => {
        const b = { select: () => b, eq: () => b, maybeSingle: () => Promise.resolve({ data: tables[t] ?? null }) };
        return b;
      },
    },
    getConfig: over.config ?? (() => Promise.resolve(cfg)),
    send: (m) => {
      if (over.sendThrows) return Promise.reject(new Error('boom'));
      sent.push(m);
      return Promise.resolve({ ok: over.sendOk ?? true, status: over.sendOk === false ? 500 : 200, bodyText: '' });
    },
  };
  return { deps, sent };
}

const input = { userId: 'u1', eventId: 'e1', eventDate: '2026-12-20', metadata: CONSENT, customerEmail: 'stripe@example.test' };

Deno.test('paid event: confirmation with withdrawal info, consent notice and escaped seller details', async () => {
  const { deps, sent } = setup();
  assertEquals(await sendPaidEventConfirmation(deps, input), true);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].to, 'anna@example.test');
  const html = sent[0].html;
  assert(html.includes('Träff &lt;1&gt;'));
  assert(html.includes('ingen ångerrätt för träffar med fast datum'));
  assert(html.includes('Du har uttryckligen begärt att träffen genomförs'));
  assert(html.includes('Säljare: Firma &lt;AB&gt;'));
  assert(html.includes('Org.nr: 556000-0000'));
  assert(html.includes('Momsreg.nr: SE556000000001'));
  assert(!html.includes('Firma <AB>'));
});

Deno.test('paid event: English profile gets an English mail', async () => {
  const { deps, sent } = setup({ profile: { name: 'Anna', email: 'anna@example.test', preferred_language: 'en' } });
  await sendPaidEventConfirmation(deps, input);
  assert(sent[0].html.includes('no right of withdrawal for events held on a fixed date'));
  assert(sent[0].html.includes('VAT no.: SE556000000001'));
});

Deno.test('paid event: no consent in metadata and empty seller details leave out those parts', async () => {
  const { deps, sent } = setup({ config: () => Promise.resolve({ ...cfg, ownerAddress: '', ownerOrgNr: '', ownerVatNr: '' }) });
  await sendPaidEventConfirmation(deps, { ...input, metadata: {} });
  const html = sent[0].html;
  assert(html.includes('ingen ångerrätt för träffar med fast datum'));
  assert(!html.includes('Du har uttryckligen begärt'));
  assert(!html.includes('Säljare:'));
});

Deno.test('paid event: failures are swallowed (config, provider error, provider throws, missing event or recipient)', async () => {
  const a = setup({ config: () => Promise.reject(new Error('SITE_URL saknas')) });
  assertEquals(await sendPaidEventConfirmation(a.deps, input), false);
  assertEquals(a.sent.length, 0);
  assertEquals(await sendPaidEventConfirmation(setup({ sendOk: false }).deps, input), false);
  assertEquals(await sendPaidEventConfirmation(setup({ sendThrows: true }).deps, input), false);
  assertEquals(await sendPaidEventConfirmation(setup({ event: null }).deps, input), false);
  const noMail = setup({ profile: { name: 'A', email: null } });
  assertEquals(await sendPaidEventConfirmation(noMail.deps, { ...input, customerEmail: null }), false);
  const fallback = setup({ profile: { name: 'A', email: null } });
  assertEquals(await sendPaidEventConfirmation(fallback.deps, input), true);
  assertEquals(fallback.sent[0].to, 'stripe@example.test');
});

Deno.test('decoratePaidEventMail: falls back to the end when the template has no footer marker', () => {
  const out = decoratePaidEventMail('<p>hej</p>', { lang: 'sv', metadata: null, cfg });
  assert(out.startsWith('<p>hej</p>'));
  assert(out.includes('Säljare:'));
});
