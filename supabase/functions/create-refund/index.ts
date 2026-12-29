import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireAdmin } from '../_shared/authz.ts';
import { connectionLoader, platformErrorResponse, resolveRefundOps } from '../_shared/stripeOps.ts';
import { applyRefund, type PaymentToRefund } from '../_shared/refundPayment.ts';

const SUPABASE_URL             = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  try {
    console.log('[1] Request received', req.method);

    // ── 1. Verify the JWT ───────────────────────────────
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      console.log('[1] Saknar Authorization-header');
      return json({ error: 'Inte autentiserad.', code: 'unauthorized' }, 401);
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    console.log('[1] supabase URL:', SUPABASE_URL ? 'set' : 'MISSING', '| service key:', SUPABASE_SERVICE_ROLE_KEY ? 'set' : 'MISSING');

    // ── 2. Verify the JWT and check admin status (shared check) ────────
    const auth = await requireAdmin(req);
    if (!auth.ok) {
      console.log('[2] Nekad:', auth.reason);
      if (auth.reason === 'forbidden') return json({ error: 'Åtkomst nekad.', code: 'forbidden' }, 403);
      return json({ error: 'Ogiltig session.', code: 'session_expired' }, 401);
    }
    console.log('[2] Admin OK:', auth.userId);

    // ── 3. Fetch and validate the payment ────────────────────────────────────
    const body = await req.json();
    const { paymentId, dbOnly = false } = body;
    console.log('[3] paymentId:', paymentId, 'dbOnly:', dbOnly);

    if (!paymentId) {
      return json({ error: 'paymentId krävs.', code: 'bad_request' }, 400);
    }

    const { data: payment, error: paymentErr } = await supabase
      .from('payments')
      .select('id, user_id, course_id, service_id, purchase_type, stripe_session_id, stripe_payment_intent_id, status, amount_cents, currency, stripe_account_id')
      .eq('id', paymentId)
      .single();

    console.log('[3] payment status:', payment?.status, 'err:', paymentErr?.message);

    if (paymentErr || !payment) {
      return json({ error: 'Betalning hittades inte.', code: 'payment_not_found' }, 404);
    }

    // "Sync" may be repeated, to finish what a database error stopped.
    if (payment.status === 'refunded' && !dbOnly) {
      return json({ error: 'Betalningen är redan återbetald.', code: 'already_refunded' }, 400);
    }

    let refundId: string | null = null;

    if (!dbOnly) {
      // ── 4a. Full Stripe refund ──────────────────────────────────────
      if (payment.status !== 'completed') {
        return json({ error: 'Endast slutförda betalningar kan återbetalas via Stripe.', code: 'payment_not_completed' }, 400);
      }
      if (!payment.stripe_payment_intent_id) {
        return json({ error: 'Inget Payment Intent ID hittades – använd "Synka" istället.', code: 'missing_payment_intent' }, 400);
      }
      // Follows the payment: stripe_account_id set ⇒ the platform with exactly that account, otherwise own keys.
      // An account that is no longer connected ⇒ 409 payment_account_not_connected (refund in Stripe, then "Sync").
      const ops = await resolveRefundOps(
        corsHeaders,
        { loadConnection: connectionLoader(supabase) },
        (payment as { stripe_account_id?: string | null }).stripe_account_id ?? null,
      );
      if (ops instanceof Response) return ops;
      const refund = await ops.createRefund(
        { payment_intent: payment.stripe_payment_intent_id },
        // The platform forwards the key to Stripe (8.1). Own keys unchanged (no key).
        ops.mode === 'platform' ? `refund:${payment.id}` : undefined,
      );
      refundId = refund.id;
      console.log(`Stripe refund created: ${refundId} for payment ${paymentId}`);
    } else {
      // ── 4b. DB-only sync (refund already made externally in Stripe) ──────
      console.log(`DB-only refund sync for payment ${paymentId}`);
    }

    // ── 5. The payment, coupon, enrollment/event signup and service purchase ────
    // The same as for Stripe's events, which may get there first: every step can be repeated.
    try {
      await applyRefund(supabase, payment as unknown as PaymentToRefund, 'create-refund');
    } catch (err) {
      console.error('create-refund: the refund was not fully saved:', err);
      return json({ error: 'refund_incomplete', code: 'refund_incomplete' }, 500);
    }

    return json({ success: true, refundId });

  } catch (err) {
    const platformErr = platformErrorResponse(err, corsHeaders);
    if (platformErr) return platformErr;
    console.error('create-refund error:', err);
    return json({ error: String(err), code: 'internal_error' }, 500);
  }
});
