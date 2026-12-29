import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { connectionLoader, platformErrorResponse, resolveCheckoutOps } from '../_shared/stripeOps.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { paymentsAllowed, paymentsDisabled } from '../_shared/payments.ts';
import { getTaxProfile, stripeCheckoutTax } from '../_shared/taxProfile.ts';
import { amountTooSmall, checkMinimumCharge } from '../_shared/stripeMinimum.ts';
import { applyWithdrawalConsent, checkWithdrawalConsent, CONSENT_REQUIRED_ERROR } from '../_shared/withdrawalConsent.ts';
import { expireUnsavedSession } from '../_shared/checkoutRecords.ts';
import { saveEventCheckoutRecords } from './records.ts';
import { pageLang, siteLang, siteUrlFor } from '../_shared/sitePaths.ts';

const SUPABASE_URL              = Deno.env.get('SUPABASE_URL') ?? '';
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
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders });

  try {
    // ── 1. Verify the JWT ─────────────────────────────────
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return json({ error: 'Inte autentiserad.', code: 'unauthorized' }, 401);

    const jwt      = authHeader.replace('Bearer ', '');
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const cfg = await getSiteConfig();

    const { data: { user }, error: authErr } = await supabase.auth.getUser(jwt);
    if (authErr || !user) return json({ error: 'Ogiltig session.', code: 'session_expired' }, 401);

    // After the auth check: anonymous callers must not be able to see whether Stripe is configured.
    // Connected platform: active ⇒ the purchase goes via the platform to the connected account.
    const ops = await resolveCheckoutOps(corsHeaders, { loadConnection: connectionLoader(supabase) });
    if (ops instanceof Response) {
      console.error('[create-event-checkout-session] Stripe or the platform is not available:', ops.status);
      return ops;
    }

    // ── 2. Read body ─────────────────────────────────────────────────────
    const { eventId, eventDate, withdrawalConsent, language } = await req.json();
    const lang = siteLang(language);
    if (!eventId || !eventDate) return json({ error: 'eventId och eventDate krävs.', code: 'bad_request' }, 400);

    // ── 3. Fetch event ────────────────────────────────────────────────────
    const { data: event, error: eventErr } = await supabase
      .from('events')
      .select('id, title, price_type, price_cents, currency, is_published, max_participants')
      .eq('id', eventId)
      .single();

    if (eventErr || !event) return json({ error: 'Eventet hittades inte.', code: 'event_not_found' }, 404);
    if (!event.is_published) return json({ error: 'Eventet är inte publicerat.', code: 'event_not_published' }, 400);
    if (event.price_type !== 'paid') return json({ error: 'Eventet är inte betalt.', code: 'event_not_paid' }, 400);
    if (!event.price_cents || event.price_cents <= 0) return json({ error: 'Ogiltigt pris.', code: 'invalid_price' }, 400);
    // Payment module off ⇒ no purchases. Free events do not go through this function.
    if (!(await paymentsAllowed(supabase))) return paymentsDisabled(corsHeaders);

    // Consent to the event being carried out within the withdrawal period. Events are always bought as a private person.
    const consentCheck = checkWithdrawalConsent({ isCompany: false, withdrawalConsent, language, kind: 'event' });
    if (!consentCheck.ok) return json({ error: CONSENT_REQUIRED_ERROR }, 400);

    // ── 4. Check whether already registered and paid ─────────────────────────────
    const { data: existing } = await supabase
      .from('event_signups')
      .select('id')
      .eq('user_id', user.id)
      .eq('event_id', eventId)
      .eq('event_date', eventDate)
      .eq('payment_status', 'paid')
      .maybeSingle();

    if (existing) return json({ error: 'Du är redan anmäld till detta tillfälle.', code: 'already_signed_up' }, 400);

    // ── 4b. Check available seats before payment (trigger
    //        enforce_event_capacity also blocks in the database) ──────────────────
    if (event.max_participants != null) {
      const { count } = await supabase
        .from('event_signups')
        .select('id', { count: 'exact', head: true })
        .eq('event_id', eventId)
        .eq('event_date', eventDate)
        .eq('payment_status', 'paid');
      if ((count ?? 0) >= event.max_participants) {
        return json({ error: 'Träffen är fullbokad.', code: 'event_full' }, 409);
      }
    }

    const currency = (event.currency ?? 'SEK').toLowerCase();

    // Stripe's minimum amount. Events have no coupons, so a price under the limit is an incorrect price:
    // a clear 400 instead of Stripe's raw error (500), never free. Before the session and saved rows.
    if (checkMinimumCharge(event.price_cents, currency, false) === 'too_small') return amountTooSmall(corsHeaders);

    // ── 5. Create the Stripe Checkout Session ───────────────────────────
    // The tax profile: default = the price incl. VAT (as before).
    const taxProfile = await getTaxProfile(supabase);
    const { automaticTax, taxBehavior } = stripeCheckoutTax(taxProfile);
    const session = await ops.createCheckoutSession(applyWithdrawalConsent({
      mode:           'payment' as const,
      customer_email: user.email,
      automatic_tax:  { enabled: automaticTax },
      line_items: [{
        price_data: {
          currency,
          product_data: { name: event.title },
          unit_amount:  event.price_cents,
          ...(taxBehavior ? { tax_behavior: taxBehavior } : {}),
        },
        quantity: 1,
      }],
      metadata: {
        user_id:       user.id,
        event_id:      eventId,
        event_date:    eventDate,
        purchase_type: 'event',
      },
      success_url: siteUrlFor(cfg.siteUrl, 'community', pageLang(language)) + '?payment=success&event_id=' + eventId + '&event_date=' + eventDate,
      cancel_url:  siteUrlFor(cfg.siteUrl, 'community', pageLang(language)) + '?payment=cancelled',
      locale:      lang,
    }, consentCheck.consent, cfg.siteUrl));

    // ── 6–7. Save pending registration + audit log ──────────────────────────────
    const saved = await saveEventCheckoutRecords(supabase, {
      eventId, eventDate, userId: user.id, userEmail: user.email ?? null,
      sessionId: session.id, amountCents: event.price_cents, currency: currency.toUpperCase(),
      stripeAccountId: ops.accountId,
    });
    if (!saved.ok) {
      // The registration or the payments row was not saved ⇒ do not hand out the payment link. Close the session on a best-effort basis.
      await expireUnsavedSession((id) => ops.expireCheckoutSession(id), session.id);
      return json({ error: saved.message, code: saved.code }, saved.status);
    }

    return json({ url: session.url });

  } catch (err) {
    const platformErr = platformErrorResponse(err, corsHeaders);
    if (platformErr) return platformErr;
    console.error('create-event-checkout-session error:', err);
    return json({ error: String(err), code: 'internal_error' }, 500);
  }
});
