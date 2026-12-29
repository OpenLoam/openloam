// Shared error path for integrations whose secret is missing.
// Corresponds to api/_integration.ts. The response is always 503 with
// { error: 'integration_not_configured', integration } — never a crash
// and never anything that reveals values.

export type Integration = 'discord' | 'stripe' | 'cal' | 'mail' | 'turnstile' | 'stripe_platform' | 'blog_image_fetch' | 'open_badges';

export function notConfiguredBody(integration: Integration) {
  return { error: 'integration_not_configured', integration } as const;
}

/** `corsHeaders` is passed along so the browser can read the response (use `{}` for server-to-server). */
export function notConfigured(
  integration: Integration,
  corsHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(notConfiguredBody(integration)), {
    status: 503,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
