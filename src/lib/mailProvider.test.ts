import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { MAIL_PROVIDERS, MAIL_PROVIDER_ENV, parseMailProvider } from './mailProvider';
import { MAIL_PROVIDERS as SETUP_MAIL_PROVIDERS, OPTIONAL_EDGE_SECRETS } from '../../scripts/setup/install-lib.mjs';

describe('parseMailProvider', () => {
  it('reads known values, ignoring case and spaces like the mail layer', () => {
    expect(parseMailProvider('brevo')).toBe('brevo');
    expect(parseMailProvider(' Brevo ')).toBe('brevo');
    expect(parseMailProvider('resend')).toBe('resend');
  });

  it('missing or broken ⇒ resend', () => {
    for (const raw of [undefined, null, '', 'mailgun', '{"v":1}', 7, {}, ['brevo'], 'constructor']) {
      expect(parseMailProvider(raw)).toBe('resend');
    }
  });
});

describe('the list of providers', () => {
  it('matches the mail layer and the setup script', () => {
    const source = readFileSync(join(__dirname, '../../supabase/functions/_shared/mail.ts'), 'utf8');
    const body = source.slice(source.indexOf('export function getMailProvider'));
    const cases = [...body.slice(0, body.indexOf('\n}\n')).matchAll(/case '(\w+)':/g)].map((m) => m[1]);
    expect(cases.sort()).toEqual([...MAIL_PROVIDERS].sort());
    expect([...SETUP_MAIL_PROVIDERS].sort()).toEqual([...MAIL_PROVIDERS].sort());
  });

  it('the setup script passes on every secret the providers need', () => {
    for (const name of Object.values(MAIL_PROVIDER_ENV).flat()) expect(OPTIONAL_EDGE_SECRETS).toContain(name);
  });
});
