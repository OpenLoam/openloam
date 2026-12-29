import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FUNCTION_ERROR_KEYS } from '@/lib/functionError';

// Every code the edge functions answer with must be translated, or be listed here with the reason.
const ROOT = resolve(__dirname, '../..');
const FUNCTIONS = join(ROOT, 'supabase/functions');

/** Codes that no user sees: answers to cron, webhooks and other servers, and calls whose answer the page ignores. */
const NOT_SHOWN: Record<string, string> = {
  already_sent: 'send-campaign-email: not called by any page',
  campaign_email_not_found: 'send-campaign-email: not called by any page',
  automations_failed: 'email-automations: cron',
  scheduled_failed: 'send-scheduled-emails: cron',
  purge_failed: 'retention-purge: cron',
  missing_campaign: 'cal-webhook: Cal.com',
  rejected: 'stripe-connect-webhook: the platform',
  internal: 'stripe-connect-webhook: the platform',
  mail_failed: 'send-welcome-email: the answer is ignored',
  not_enrolled: 'send-welcome-email: the answer is ignored',
  signup_not_found: 'send-event-confirmation: only logged',
  no_email: 'send-event-confirmation: only logged',
  no_discord_account: 'discord-assign-module-role: the answer is ignored',
  module_role_missing: 'discord-assign-module-role: the answer is ignored',
  module_locked: 'discord-assign-module-role: the answer is ignored',
  invalid_json: 'admin-notify: the answer is ignored',
  service_role_required: 'admin-notify: the answer is ignored',
  unknown_type: 'admin-notify: the answer is ignored',
  unknown_action: 'discord-link, stripe-connect: a wrong call, the page shows its general message',
  discord_unavailable: 'discord-link: the profile page has its own message',
  method_not_allowed: 'a wrong call',
};

/** Functions (or shared files) whose codes are translated by a view of their own, which has a general message for the rest. */
const OWN_VIEW: Record<string, string> = {
  'blog-import-fetch-image': 'src/lib/blogExport/importer.ts',
  'confirm-newsletter': 'src/pages/ConfirmNewsletter.tsx',
  'create-instructor-statement': 'src/components/admin/fees/StatementDialog.tsx',
  'discord-check': 'src/lib/discordCheck.ts',
  'enroll-participants': 'src/lib/manualEnrollment.ts',
  'open-badges': 'src/lib/certificates/badge.ts',
  'send-participant-email': 'src/lib/participants.ts',
  'stripe-connect': 'src/hooks/useStripeConnection.ts',
  '_shared/invoiceOrder.ts': 'src/lib/invoiceOrder.ts',
  '_shared/coursePricing.ts': 'src/lib/invoiceOrder.ts',
  'create-invoice-order': 'src/lib/invoiceOrder.ts',
  // MCP: read by the AI client, not by a page.
  '_shared/mcpServer.ts': 'supabase/functions/site-mcp/index.ts',
};

/** English technical answers to wrong or anonymous calls, from before codes were used. No new ones. */
const PLAIN_ENGLISH = ['Unauthorized', 'Forbidden', 'Method not allowed', 'Invalid signature', 'Invalid JSON', 'connection lost',
  'The connection to the mail service was lost. Some of these may have arrived.'];

type Line = { file: string; owner: string; text: string };
const lines: Line[] = (readdirSync(FUNCTIONS, { recursive: true }) as string[])
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.generated.ts'))
  .flatMap((file) => readFileSync(join(FUNCTIONS, file), 'utf8').split('\n')
    .filter((text) => !/^\s*(\/\/|\*|\/\*)/.test(text) && !/console\.|throw new/.test(text))
    .map((text) => ({ file, owner: file.startsWith('_shared/') ? file : file.split('/')[0], text })));

const isCode = (s: string) => /^[a-z][a-z0-9_]*$/.test(s);
/** The string literals of a property's value: `'a'`, `x ? 'a' : 'b'` and `x ?? 'a'`. */
const literals = (text: string, prop: string) =>
  [...text.matchAll(new RegExp(`\\b${prop}: ((?:'[^']*'|\`[^\`]*\`|[^,{}'\`])*)`, 'g'))]
    .flatMap((m) => [...m[1].matchAll(/'([^']*)'|`([^`]*)`/g)].map((l) => l[1] ?? l[2]));

/** Codes next to a text (`code`), and codes as `error` or in an `…_ERROR` constant. */
const beside = lines.flatMap((l) => (/\b(error|message|reason): /.test(l.text)
  ? [...literals(l.text, 'code'), ...literals(l.text, 'errorCode')].map((code) => ({ ...l, code })) : []));
const asError = lines.flatMap((l) => [
  ...literals(l.text, 'error').filter(isCode),
  ...[...l.text.matchAll(/_ERROR = '([a-z0-9_]+)'/g)].map((m) => m[1]),
].map((code) => ({ ...l, code })));

describe('error codes from the edge functions', () => {
  it('finds the codes (the search itself works)', () => {
    expect(beside.length).toBeGreaterThan(80);
    expect(asError.map((c) => c.code)).toEqual(expect.arrayContaining(['captcha_failed', 'payments_disabled', 'integration_not_configured']));
  });

  it('a text in an error answer always has a code beside it', () => {
    const missing = lines.filter((l) => {
      const texts = [...literals(l.text, 'error'), ...(/ok: false/.test(l.text) ? literals(l.text, 'message') : [])];
      const thrown = /\berror: (String\(|\w+\.message\b)/.test(l.text) && /json\(|JSON\.stringify/.test(l.text);
      return (thrown || texts.some((s) => s && !isCode(s) && !PLAIN_ENGLISH.includes(s))) && !/\b(code|errorCode): /.test(l.text);
    });
    expect(missing.map((l) => `${l.file}: ${l.text.trim()}`)).toEqual([]);
  });

  it('every code is translated, or listed as not shown or shown by its own view', () => {
    const known = (code: string) => code in FUNCTION_ERROR_KEYS || code in NOT_SHOWN;
    const unknown = [...beside.filter((c) => !known(c.code)), ...asError.filter((c) => !known(c.code) && !(c.owner in OWN_VIEW))];
    expect(unknown.map((c) => `${c.file}: ${c.code}`)).toEqual([]);
  });

  it('the lists have no entries that no function uses', () => {
    const source = lines.map((l) => l.text).join('\n');
    const unused = [...Object.keys(FUNCTION_ERROR_KEYS), ...Object.keys(NOT_SHOWN)].filter((code) => !source.includes(`'${code}'`));
    expect(unused).toEqual([]);
    for (const [owner, view] of Object.entries(OWN_VIEW)) {
      expect(lines.some((l) => l.owner === owner), owner).toBe(true);
      expect(() => readFileSync(join(ROOT, view)), view).not.toThrow();
    }
  });

  it.each(['src/i18n/locales/en', 'language-packs/sv/locales'])('every translation exists in %s', (dir) => {
    for (const [code, key] of Object.entries(FUNCTION_ERROR_KEYS)) {
      const [ns, path] = key.split(':');
      const texts = JSON.parse(readFileSync(join(ROOT, dir, `${ns}.json`), 'utf8')) as unknown;
      const found = path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], texts);
      expect(typeof found, `${code} → ${key}`).toBe('string');
    }
  });
});
