/**
 * stripe-connect-webhook (Stripe Connect etapp 6)
 * Receives Stripe events that the platform forwards and runs the same handler as
 * stripe-webhook. See handler.ts and docs/stripe-platform-contract.md.
 *
 * verify_jwt = false (supabase/config.toml): the caller is the platform, which is verified with HMAC.
 * Secrets: STRIPE_PLATFORM_URL, STRIPE_PLATFORM_INSTALLATION_ID, STRIPE_PLATFORM_SECRET
 * (+ _NEXT on rotation). If they are missing the function responds 503.
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { readPlatformConfig } from '../_shared/platformClient.ts';
import { handleStripeEvent } from '../stripe-webhook/handle.ts';
import type { LogDb } from '../stripe-webhook/eventLog.ts';
import { handleRequest } from './handler.ts';
import { createStore } from './store.ts';

serve((req) => {
  // Read the configuration in the handler, never at top level.
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  return handleRequest(req, {
    platformConfig: readPlatformConfig(),
    store: createStore(db),
    handleEvent: (event) => handleStripeEvent(event, db),
    logDb: db as unknown as LogDb,
  });
});
