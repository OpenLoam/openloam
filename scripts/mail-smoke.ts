// Test send against the real mail provider via supabase/functions/_shared/mail.ts
// – the same code the edge functions use. Runs locally, does not touch the database.
//
// The provider is chosen with MAIL_PROVIDER (default `resend`), as in the edge functions,
// and its API key is read from the env variable the adapter lists in
// `requiredEnv` (RESEND_API_KEY for Resend, BREVO_API_KEY for Brevo).
//
// Sends two messages to --to:
//   1. a single email (sendMail), with List-Unsubscribe headers
//   2. a batch with one email (sendBatch), as send-email and campaigns use
//
// Usage (the key is read from the environment, never write it on the command line):
//   read -s RESEND_API_KEY && export RESEND_API_KEY
//   deno run --allow-env --allow-net scripts/mail-smoke.ts \
//     --to you@example.com --from "Name <noreply@verified-domain.example>"
//
// Another provider: export MAIL_PROVIDER=<name> and that provider's key instead.
// --from must be an address on a domain verified with the chosen provider.

import {
  getMailProvider, mailProviderName, sendBatch, sendMail, type MailResult,
} from '../supabase/functions/_shared/mail.ts';

function arg(name: string): string | undefined {
  const i = Deno.args.indexOf(`--${name}`);
  return i >= 0 ? Deno.args[i + 1] : undefined;
}

const to = arg('to');
const from = arg('from');
if (!to || !from) {
  console.error('Give --to <address> and --from "Name <address>".');
  Deno.exit(2);
}

const provider = mailProviderName();
let requiredEnv: readonly string[];
try {
  requiredEnv = getMailProvider().requiredEnv;
} catch (e) {
  console.error((e as Error).message);
  Deno.exit(2);
}
const missing = requiredEnv.filter((name) => !Deno.env.get(name));
if (missing.length > 0) {
  console.error(`${missing.join(', ')} missing in the environment (MAIL_PROVIDER=${provider}).`);
  Deno.exit(2);
}
console.log(`Provider: ${provider} (key from ${requiredEnv.join(', ')})`);

const stamp = new Date().toISOString();
const report = (label: string, r: MailResult) =>
  console.log(`${r.ok ? '✅' : '❌'} ${label}: HTTP ${r.status} ${r.bodyText}`);

const single = await sendMail({
  from, to,
  subject: `Test email 1/2 (sendMail, ${provider}) ${stamp}`,
  html: `<p>Single email via <code>_shared/mail.ts</code> (${provider}), ${stamp}.</p>`,
  text: `Single email via _shared/mail.ts (${provider}), ${stamp}.`,
  headers: {
    'List-Unsubscribe': '<https://example.com/avregistrering?test=1>',
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  },
});
report('sendMail', single);

const batch = await sendBatch([{
  from, to,
  subject: `Test email 2/2 (sendBatch, ${provider}) ${stamp}`,
  html: `<p>Batch email via <code>_shared/mail.ts</code> (${provider}), ${stamp}.</p>`,
}]);
report('sendBatch', batch);

Deno.exit(single.ok && batch.ok ? 0 : 1);
