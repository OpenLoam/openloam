import { describe, it, expect } from 'vitest';
import {
  INTEGRATION_IDS, INTEGRATION_LIST, INTEGRATIONS, integrationEnvVars, integrationStatus, isConfigured, isNotConfiguredError,
  missingIntegrations, type IntegrationConfig,
} from './integrations';
import { MODULE_LIST } from '@/modules/registry';

const EMPTY: IntegrationConfig = { bookingUrl: '', discord: { guildId: '' }, turnstileSiteKey: '', gaId: '' };
const FULL: IntegrationConfig = {
  bookingUrl: 'https://cal.com/x', discord: { guildId: '123' }, turnstileSiteKey: 'k', gaId: 'G-1',
};

describe('integrationStatus / isConfigured', () => {
  it('missing key ⇒ missing for client-checked integrations', () => {
    for (const id of ['discord', 'cal', 'turnstile', 'ga'] as const) {
      expect(integrationStatus(id, {}, EMPTY)).toBe('missing');
      expect(isConfigured(id, {}, EMPTY)).toBe(false);
    }
  });

  it('set key ⇒ configured', () => {
    for (const id of ['discord', 'cal', 'turnstile', 'ga'] as const) {
      expect(isConfigured(id, {}, FULL)).toBe(true);
    }
  });

  it('Discord and Cal can be configured via admin_settings (context)', () => {
    expect(isConfigured('discord', { discordGuildId: '999' }, EMPTY)).toBe(true);
    expect(isConfigured('cal', { bookingUrl: 'https://cal.com/y' }, EMPTY)).toBe(true);
  });

  it('server secrets are not decided in the browser', () => {
    expect(integrationStatus('stripe', {}, FULL)).toBe('server');
    expect(integrationStatus('mail', {}, EMPTY)).toBe('server');
    expect(isConfigured('stripe', {}, FULL)).toBe(false);
  });

  it('email shows the variables of the provider in use', () => {
    expect(integrationEnvVars(INTEGRATIONS.mail, 'resend')).toEqual(['RESEND_API_KEY']);
    expect(integrationEnvVars(INTEGRATIONS.mail, 'brevo')).toEqual(['MAIL_PROVIDER', 'BREVO_API_KEY']);
    for (const p of ['resend', 'brevo'] as const) {
      for (const v of integrationEnvVars(INTEGRATIONS.mail, p)) expect(INTEGRATIONS.mail.envVars).toContain(v);
    }
    expect(integrationEnvVars(INTEGRATIONS.stripe, 'brevo')).toBe(INTEGRATIONS.stripe.envVars);
  });

  it('Bunny requires no key in the app', () => {
    expect(integrationStatus('bunny', {}, EMPTY)).toBe('none');
  });

  it('the list covers all ids and has only variable names (no values)', () => {
    expect(INTEGRATION_LIST.map((i) => i.id)).toEqual([...INTEGRATION_IDS]);
    for (const i of INTEGRATION_LIST) {
      for (const v of i.envVars) expect(v).toMatch(/^[A-Z][A-Z0-9_]+$/);
    }
  });
});

describe('missingIntegrations and the module registry', () => {
  it('community requires discord, bookings no longer exist', () => {
    const req = (id: string) => MODULE_LIST.find((m) => m.id === id)?.requires;
    expect(req('community')).toEqual(['discord']);
    expect(MODULE_LIST.some((m) => (m.id as string) === 'bookings')).toBe(false);
  });

  it('lists only what provably is missing', () => {
    expect(missingIntegrations(['discord', 'stripe'], {}, EMPTY)).toEqual(['discord']);
    expect(missingIntegrations(['discord'], {}, FULL)).toEqual([]);
    expect(missingIntegrations(undefined, {}, EMPTY)).toEqual([]);
  });
});

describe('isNotConfiguredError', () => {
  it('recognizes the default response', () => {
    expect(isNotConfiguredError({ error: 'integration_not_configured', integration: 'stripe' })).toBe(true);
    expect(isNotConfiguredError({ error: 'annat' })).toBe(false);
    expect(isNotConfiguredError(null)).toBe(false);
  });
});
