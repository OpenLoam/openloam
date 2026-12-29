import { siteConfig } from '@/config/site';
import { MAIL_PROVIDER_ENV, type MailProviderId } from '@/lib/mailProvider';

/**
 * External integrations and whether they are configured.
 *
 * The browser can only determine what exists as `VITE_*` variables or in
 * `admin_settings`. Secrets such as the Stripe and email keys are stored as
 * Supabase secrets and are deliberately invisible here: an endpoint that revealed
 * which secrets exist would be an unnecessary information leak. These get
 * status `server` — the edge function itself answers `integration_not_configured`
 * (503) if the key is missing.
 */
export const INTEGRATION_IDS = ['discord', 'cal', 'stripe', 'mail', 'turnstile', 'bunny', 'ga'] as const;
export type IntegrationId = (typeof INTEGRATION_IDS)[number];

/**
 * - `configured`: key/setting exists
 * - `missing`: absent (the UI should hide the feature or show "Not configured")
 * - `server`: checked only on the server, cannot be determined in the browser
 * - `none`: the app uses no key for the integration
 */
export type IntegrationStatus = 'configured' | 'missing' | 'server' | 'none';

export type IntegrationDef = {
  id: IntegrationId;
  /** i18n keys in the `admin` namespace. */
  labelKey: string;
  hintKey: string;
  /** Names of env variables/secrets (never values). */
  envVars: readonly string[];
  /** Where the status is determined. */
  checkedIn: 'client' | 'server' | 'none';
};

export const INTEGRATIONS: Record<IntegrationId, IntegrationDef> = {
  discord: {
    id: 'discord', labelKey: 'integrations.items.discord.label', hintKey: 'integrations.items.discord.hint',
    envVars: ['VITE_DISCORD_GUILD_ID', 'DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET'],
    checkedIn: 'client',
  },
  cal: {
    id: 'cal', labelKey: 'integrations.items.cal.label', hintKey: 'integrations.items.cal.hint',
    envVars: ['VITE_BOOKING_URL', 'CAL_WEBHOOK_SECRET'],
    checkedIn: 'client',
  },
  stripe: {
    id: 'stripe', labelKey: 'integrations.items.stripe.label', hintKey: 'integrations.items.stripe.hint',
    envVars: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
    checkedIn: 'server',
  },
  mail: {
    id: 'mail', labelKey: 'integrations.items.mail.label', hintKey: 'integrations.items.mail.hint',
    // Everything any provider uses; `integrationEnvVars` narrows it to the chosen one.
    envVars: ['MAIL_PROVIDER', 'RESEND_API_KEY', 'BREVO_API_KEY'],
    checkedIn: 'server',
  },
  turnstile: {
    id: 'turnstile', labelKey: 'integrations.items.turnstile.label', hintKey: 'integrations.items.turnstile.hint',
    envVars: ['VITE_TURNSTILE_SITE_KEY'],
    checkedIn: 'client',
  },
  bunny: {
    id: 'bunny', labelKey: 'integrations.items.bunny.label', hintKey: 'integrations.items.bunny.hint',
    envVars: [],
    checkedIn: 'none',
  },
  ga: {
    id: 'ga', labelKey: 'integrations.items.ga.label', hintKey: 'integrations.items.ga.hint',
    envVars: ['VITE_GA_ID'],
    checkedIn: 'client',
  },
};

export const INTEGRATION_LIST: IntegrationDef[] = INTEGRATION_IDS.map((id) => INTEGRATIONS[id]);

/** The variables to show for an integration. For email only those of the provider in use. */
export function integrationEnvVars(def: IntegrationDef, mailProvider: MailProviderId): readonly string[] {
  return def.id === 'mail' ? MAIL_PROVIDER_ENV[mailProvider] : def.envVars;
}

/** Subset of `siteConfig` that determines the status (injected in tests). */
export type IntegrationConfig = {
  bookingUrl: string;
  discord: { guildId: string };
  turnstileSiteKey: string;
  gaId: string;
};

/**
 * Values that can come from `admin_settings` instead of env
 * (`useSiteSettings()` has already merged them with `siteConfig`).
 */
export type IntegrationContext = {
  discordGuildId?: string;
  bookingUrl?: string;
};

export function integrationStatus(
  id: IntegrationId,
  ctx: IntegrationContext = {},
  cfg: IntegrationConfig = siteConfig,
): IntegrationStatus {
  switch (id) {
    case 'discord': return (ctx.discordGuildId || cfg.discord.guildId) ? 'configured' : 'missing';
    case 'cal':     return (ctx.bookingUrl || cfg.bookingUrl) ? 'configured' : 'missing';
    case 'turnstile': return cfg.turnstileSiteKey ? 'configured' : 'missing';
    case 'ga':      return cfg.gaId ? 'configured' : 'missing';
    case 'stripe':
    case 'mail':    return 'server';
    case 'bunny':   return 'none';
  }
}

/** True only when the browser can confirm that the key/setting exists. */
export function isConfigured(
  id: IntegrationId,
  ctx: IntegrationContext = {},
  cfg: IntegrationConfig = siteConfig,
): boolean {
  return integrationStatus(id, ctx, cfg) === 'configured';
}

/** The ones of `requires` that are provably missing (server-checked ones do not count). */
export function missingIntegrations(
  requires: readonly IntegrationId[] | undefined,
  ctx: IntegrationContext = {},
  cfg: IntegrationConfig = siteConfig,
): IntegrationId[] {
  return (requires ?? []).filter((id) => integrationStatus(id, ctx, cfg) === 'missing');
}

/** Response from an edge function/`/api` that lacks a key (see `_shared/integration.ts`). */
export function isNotConfiguredError(body: unknown): boolean {
  return !!body && typeof body === 'object' && (body as { error?: unknown }).error === 'integration_not_configured';
}
