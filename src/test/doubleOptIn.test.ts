import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// Double opt-in for leads. The mailers read only `subscribed_to_newsletter`, which is true
// only for confirmed consents and consents from before double opt-in, so a pending request can
// never receive marketing. These checks keep that property from eroding.
describe('double opt-in for leads', () => {
  const migration = read('supabase/migrations/20261218100000_double_opt_in_leads.sql');

  it('the migration marks existing consents instead of removing them', () => {
    expect(migration).toMatch(/consent_before_double_optin boolean NOT NULL DEFAULT false/);
    expect(migration).toMatch(/SET consent_before_double_optin = true\s+WHERE subscribed_to_newsletter = true/);
    expect(migration).not.toMatch(/SET subscribed_to_newsletter = false/);
  });

  it('only the hash of the token is stored, and it is unique', () => {
    expect(migration).toMatch(/newsletter_confirm_token_hash text/);
    expect(migration).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS campaign_leads_newsletter_confirm_token_hash_idx/);
    expect(migration).not.toMatch(/newsletter_confirm_token text/);
  });

  it('send-email and send-campaign-email count only subscribed_to_newsletter, never a pending request', () => {
    for (const f of ['supabase/functions/_shared/mailing.ts', 'supabase/functions/_shared/campaignMailing.ts']) {
      const src = read(f);
      expect(src, f).toMatch(/\.eq\('subscribed_to_newsletter', true\)/);
      expect(src, f).not.toMatch(/newsletter_requested_at|newsletter_confirm/);
    }
  });

  it('forms and the Cal.com webhook never write subscribed_to_newsletter (only the confirmation does)', () => {
    for (const f of ['supabase/functions/claim-campaign-freebie/handler.ts', 'supabase/functions/cal-webhook/index.ts', 'supabase/functions/cal-webhook/lead.ts']) {
      const code = read(f).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      expect(code, f).not.toMatch(/subscribed_to_newsletter\s*[:,]/);
      expect(code, f).not.toMatch(/from\('email_preferences'\)/);
    }
    expect(read('supabase/functions/_shared/newsletterConsent.ts')).toMatch(/subscribed_to_newsletter: true/);
  });

  it('confirm-newsletter runs without JWT (the token in the link is the authorization)', () => {
    expect(read('supabase/config.toml')).toMatch(/\[functions\.confirm-newsletter\]\s+verify_jwt = false/);
  });

  it('the confirmation page is reachable when the site is locked', () => {
    const lock = read('src/lib/siteLock.ts');
    expect(lock).toContain("'/bekrafta-prenumeration'");
    expect(lock).toContain("'/confirm-subscription'");
  });
});
