import type { VercelResponse } from './_http.js';

// Shared error path for integrations whose key/secret is missing.
// Mirrors supabase/functions/_shared/integration.ts. The response is always
// 503 with { error: 'integration_not_configured', integration }; never a
// crash and never anything that reveals values.

export type Integration = 'discord' | 'stripe' | 'cal' | 'mail' | 'turnstile';

export const NOT_CONFIGURED_STATUS = 503;

export function notConfiguredBody(integration: Integration) {
  return { error: 'integration_not_configured', integration } as const;
}

export function sendNotConfigured(res: VercelResponse, integration: Integration) {
  return res.status(NOT_CONFIGURED_STATUS).json(notConfiguredBody(integration));
}
