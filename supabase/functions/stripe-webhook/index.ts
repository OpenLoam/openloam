import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type Stripe from 'npm:stripe@14';
import { notConfigured } from '../_shared/integration.ts';
import { resolveWebhookOps } from '../_shared/stripeOps.ts';
import { handleStripeEvent } from './handle.ts';
import { claimEvent, runLogged, type LogDb } from './eventLog.ts';

const STRIPE_SECRET_KEY         = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const STRIPE_WEBHOOK_SECRET     = Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '';
const SUPABASE_URL              = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  // Missing key/signing secret ⇒ a clear 503. Unsigned is never let through.
  if (!STRIPE_SECRET_KEY || !STRIPE_WEBHOOK_SECRET) {
    console.error('[stripe-webhook] STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET is missing');
    return notConfigured('stripe');
  }

  // ── 1. Verify the Stripe signature ───────────────────────────
  const sig = req.headers.get('stripe-signature');
  if (!sig) {
    return new Response('Missing stripe-signature header', { status: 400 });
  }

  const rawBody = await req.text();
  let event: Stripe.Event;

  const ops = await resolveWebhookOps();
  if (ops instanceof Response) return ops;

  try {
    event = await ops.constructEvent(rawBody, sig, STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature verification failed:', err);
    return new Response(`Webhook Error: ${err}`, { status: 400 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // Event log: atomic claim against double processing. The log must never stop a purchase
  // ('unavailable' ⇒ treat as before). Rerunning an already 'processed' event (e.g. a resend
  // from the Stripe dashboard) requires the row to be deleted: delete from stripe_events where event_id = 'evt_…'.
  const logDb = supabase as unknown as LogDb;
  const claim = await claimEvent(logDb, event);
  if (claim === 'duplicate') {
    return new Response(JSON.stringify({ received: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (claim === 'inflight') return new Response('Event in progress', { status: 409 });

  const handle = () => handleStripeEvent(event, supabase);
  return claim === 'claimed' ? await runLogged(logDb, event, handle) : await handle();
});
