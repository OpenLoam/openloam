/**
 * stripe-connect (Stripe Connect etapp 4)
 * OAuth connection of the installation's Stripe account via the platform. See handler.ts and
 * docs/stripe-platform-contract.md.
 *
 * verify_jwt = false (supabase/config.toml): the return from the platform is a browser redirect without a
 * JWT. POST actions check admin themselves with requireAdmin; the return is verified with HMAC-signed
 * state (single-use, 10 min).
 *
 * Secrets: STRIPE_PLATFORM_URL, STRIPE_PLATFORM_INSTALLATION_ID, STRIPE_PLATFORM_SECRET
 * (+ STRIPE_PLATFORM_SECRET_NEXT on rotation). If they are missing the function responds 503.
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireAdmin } from '../_shared/authz.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { platformRequest, readPlatformConfig } from '../_shared/platformClient.ts';
import { handleRequest } from './handler.ts';
import { createStore } from './store.ts';

serve((req) => {
  // Read the configuration in the handler, never at top level.
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  const db = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  return handleRequest(req, {
    requireAdmin,
    platformConfig: readPlatformConfig(),
    platform: platformRequest,
    store: createStore(db),
    getSiteUrl: async () => (await getSiteConfig()).siteUrl,
    returnUrl: `${supabaseUrl}/functions/v1/stripe-connect`,
  });
});
