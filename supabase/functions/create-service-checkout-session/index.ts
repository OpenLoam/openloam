// verify_jwt: false (handled by the function internally via supabase.auth.getUser)
import { readNotifySettings } from '../_shared/notifySettings.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { resolveCouponId } from '../_shared/couponId.ts';
import { insertWithCouponId } from '../_shared/couponColumn.ts';
import { claimCoupon } from '../_shared/couponClaim.ts';
import { orderFailed, saveCheckoutOrAbandon } from '../_shared/checkoutRecords.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type Stripe from 'npm:stripe@14';
import { connectionLoader, platformErrorResponse, resolveCheckoutOps } from '../_shared/stripeOps.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { adminMailLang, EMAIL_TEXT, fill } from '../_shared/emailI18n.ts';
import { sendMail } from '../_shared/mail.ts';
import { paymentsAllowed, paymentsDisabled } from '../_shared/payments.ts';
import { buildServiceSessionParams, freeServiceAdminEmailHtml, serviceLineAmountCents, servicePendingPaymentFields } from '../_shared/serviceCharge.ts';
import { amountTooSmall } from '../_shared/stripeMinimum.ts';
import { resolveCheckoutAmount } from '../_shared/checkoutAmount.ts';
import { getTaxProfile } from '../_shared/taxProfile.ts';
import { serviceBasePriceCents, validateServiceCoupon } from '../_shared/servicePricing.ts';
import { applyWithdrawalConsent, checkWithdrawalConsent, CONSENT_REQUIRED_ERROR } from '../_shared/withdrawalConsent.ts';
import { sendDiscordChannelEmbed, buildAdminDiscordEmbed } from '../_shared/discord.ts';
import { pageLang, siteLang } from '../_shared/sitePaths.ts';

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
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  try {
    // ── 1. Verify the user's JWT ──────────────────────────────────────────
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return json({ error: 'Inte autentiserad.', code: 'unauthorized' }, 401);
    }

    const jwt      = authHeader.replace('Bearer ', '');
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const cfg = await getSiteConfig();

    const { data: { user }, error: authErr } = await supabase.auth.getUser(jwt);
    if (authErr || !user) {
      return json({ error: 'Ogiltig session.', code: 'session_expired' }, 401);
    }

    // After the auth check: anonymous callers must not be able to see whether Stripe is configured.
    // Connected platform: active ⇒ the purchase goes via the platform to the connected account.
    const ops = await resolveCheckoutOps(corsHeaders, { loadConnection: connectionLoader(supabase) });
    if (ops instanceof Response) {
      console.error('[create-service-checkout-session] Stripe or the platform is not available:', ops.status);
      return ops;
    }

    // ── 2. Read the request body ───────────────────────────────────────────────────
    const { serviceId, couponCode, customerType, withdrawalConsent, language } = await req.json();
    if (!serviceId) {
      return json({ error: 'serviceId krävs.', code: 'bad_request' }, 400);
    }
    const isCompany = customerType === 'company';


    // ── 3. Fetch the service ─────────────────────────────────────────────────────
    const { data: service, error: serviceErr } = await supabase
      .from('services')
      .select('id, title, slug, price_cents, price_company_cents, currency, is_published, allow_multiple_purchases')
      .eq('id', serviceId)
      .single();

    if (serviceErr || !service) {
      return json({ error: 'Tjänsten hittades inte.', code: 'service_not_found' }, 404);
    }
    if (!service.is_published) {
      return json({ error: 'Tjänsten är inte publicerad.', code: 'service_not_published' }, 400);
    }

    // Choose the right price based on customer type. The company price is excl. tax; if it is missing the net is computed
    // from the private price so that the tax is not added twice.
    const taxProfile = await getTaxProfile(supabase);
    const basePriceCents = serviceBasePriceCents(service, isCompany, taxProfile);

    if (!basePriceCents) {
      return json({ error: 'Tjänsten har inget betalningspris.', code: 'invalid_price' }, 400);
    }

    // ── 4. Check whether the user has already bought the service ────────────────────────────
    if (!service.allow_multiple_purchases) {
      const { data: existing } = await supabase
        .from('service_purchases')
        .select('id')
        .eq('user_id', user.id)
        .eq('service_id', serviceId)
        .in('payment_status', ['paid', 'invoiced'])
        .limit(1)
        .maybeSingle();

      if (existing) {
        return json({ error: 'Du har redan köpt denna tjänst.', code: 'already_purchased' }, 400);
      }
    }

    const currency = (service.currency ?? 'SEK').toLowerCase();

    // Payment module off ⇒ no purchases where something is to be paid. A 100 % coupon
    // (finalPriceCents 0) is still registered without Stripe.
    const paymentsOn = await paymentsAllowed(supabase);

    // ── 5. Validate and apply coupon (if given) ──────────────────────────
    let discountCents    = 0;
    let finalPriceCents  = basePriceCents;
    let appliedCouponCode: string | null = null;
    let couponRowId: string | null = null;
    let roundedToFree = false;

    const coupon = await validateServiceCoupon(supabase, { code: couponCode, serviceId, baseCents: basePriceCents, isCompany });
    if (coupon && !coupon.ok) {
      return json({ error: coupon.error, code: coupon.errorCode }, coupon.status);
    }

    if (coupon?.ok) {
      const trimmedCode = coupon.code;
      discountCents   = coupon.discountCents;
      finalPriceCents = coupon.finalPriceCents;
      // Stripe's minimum amount: a coupon that leaves 0 < charged amount (incl. added company VAT) < limit
      // ⇒ free purchase as with 100 %. Before all counts and created objects below.
      const amount = resolveCheckoutAmount({
        originalCents: basePriceCents, discountCents, finalCents: finalPriceCents,
        chargedCents: serviceLineAmountCents(finalPriceCents, isCompany, taxProfile), currency, hasCoupon: true,
      });
      if (amount.ok) {
        roundedToFree   = amount.roundedToFree;
        discountCents   = amount.discountCents;
        finalPriceCents = amount.finalPriceCents;
      }
      // Before the coupon count and the Stripe session below, so that nothing is counted or created needlessly.
      if (finalPriceCents > 0 && !paymentsOn) return paymentsDisabled(corsHeaders);

      // The id for the usage count comes from validate_coupon (the same row that was validated, never a
      // removed row with the same code). If the id is missing ⇒ stop instead of guessing by code.
      const resolvedId = await resolveCouponId(supabase, trimmedCode, coupon.couponId);
      if (!resolvedId) {
        return json({ error: 'Kupongkod hittades inte.', code: 'coupon_invalid' }, 400);
      }
      couponRowId = resolvedId;

      // No Stripe coupon/promotion code: the discount is computed by the platform (validate_coupon) and Stripe
      // charges the finished amount, so the total in Checkout is always exactly what was shown.

      appliedCouponCode = trimmedCode;
    }

    // Payment module off comes before the amount check (as in the course checkout).
    if (finalPriceCents > 0 && !paymentsOn) return paymentsDisabled(corsHeaders);

    // Without a coupon a price under Stripe's limit is an incorrect price: never free, a clear 400 instead of 500.
    if (!coupon?.ok) {
      const amount = resolveCheckoutAmount({
        originalCents: basePriceCents, discountCents: 0, finalCents: finalPriceCents,
        chargedCents: serviceLineAmountCents(finalPriceCents, isCompany, taxProfile), currency, hasCoupon: false,
      });
      if (!amount.ok) return amountTooSmall(corsHeaders);
    }

    // ── 6. 100% discount → register directly without Stripe ───────────────────────
    if (finalPriceCents === 0) {
      const claim = await claimCoupon(supabase, couponRowId);
      if (!claim.ok) return json({ error: claim.error, code: claim.code }, claim.status);

      // Save as paid directly (no Stripe session)
      const { error: spErr } = await supabase.from('service_purchases').insert({
        service_id:        serviceId,
        user_id:           user.id,
        payment_status:    'paid',
        amount_paid_cents: 0,
        currency_paid:     currency.toUpperCase(),
        paid_at:           new Date().toISOString(),
      });
      // No purchase ⇒ the coupon counted up above is released. There is no Stripe session here.
      if (spErr) await claim.release();
      if (spErr) {
        console.error('service_purchases insert error:', spErr);
        return json({ error: 'Kunde inte registrera köpet. Försök igen.', code: 'order_failed' }, 500);
      }

      const { error: payErr } = await insertWithCouponId(supabase, 'payments', {
        user_id:               user.id,
        service_id:            serviceId,
        amount_cents:          0,
        currency:              currency.toUpperCase(),
        purchase_type:         'service',
        status:                'paid',
        user_email:            user.email ?? null,
        coupon_code:           appliedCouponCode,
        coupon_id:             appliedCouponCode ? couponRowId : null,
        discount_cents:        discountCents,
        original_amount_cents: basePriceCents,
        customer_type:         isCompany ? 'company' : 'private',
      });
      if (payErr) {
        console.error('payments insert error:', payErr);
        // service_purchase already saved – log but still return free: true
      }

      // Admin notification inline (avoids inter-function HTTP)
      try {
        const ns = await readNotifySettings(supabase, ['notify_new_enrollments', 'discord_notify_new_enrollments']);

        const adminEmail       = ns['admin_email']?.trim();
        const emailOn          = adminEmail && ns['notify_new_enrollments'] !== 'false';
        const discordChannelId = ns['discord_admin_channel_id']?.trim();
        const discordOn        = discordChannelId && ns['discord_notify_new_enrollments'] === 'true';

        const payload = {
          service_name:  service.title,
          course_name:   service.title,
          course_id:     serviceId,
          user_email:    user.email ?? '',
          user_id:       user.id,
          amount_cents:  '0',
          currency:      currency.toUpperCase(),
          coupon_code:   appliedCouponCode ?? '',
          purchase_type: 'service',
        };

        if (emailOn) {
          const a = EMAIL_TEXT[adminMailLang()].admin;
          const amountStr = `0 ${currency.toUpperCase()} ${roundedToFree ? a.couponBelowMinimum : a.couponFull}`;
          const html = freeServiceAdminEmailHtml(service.title, user.email, amountStr, appliedCouponCode);
          await sendMail({ from: `${a.sender} <${cfg.senderEmail}>`, to: adminEmail, subject: fill(a.serviceSubject, { title: service.title, who: user.email ?? '' }), html });
        }

        if (discordOn) {
          const embed = buildAdminDiscordEmbed('new_service_purchase', payload);
          await sendDiscordChannelEmbed(discordChannelId!, embed);
        }
      } catch (e) {
        console.error('admin-notifiering (free service):', e);
      }

      return json({ free: true });
    }

    // Consent to the service starting within the withdrawal period: private purchases to be paid require it
    // (companies have no right of withdrawal). After the paymentsAllowed checks above, before Stripe.
    const consentCheck = checkWithdrawalConsent({ isCompany, withdrawalConsent, language, kind: 'service' });
    if (!consentCheck.ok) return json({ error: CONSENT_REQUIRED_ERROR }, 400);

    // ── 7. Create the Stripe Checkout Session ────────────────────
    // The tax profile. Default: private = price incl. VAT, company = price excl. VAT →
    // the tax (the profile's rate) is added manually so Stripe shows the right total.
    // The final price after coupon (the platform's rounding) ⇒ Stripe charges exactly what was shown, and
    // the line text shows code and list price because Stripe sees no discount.
    const sessionParams: Stripe.Checkout.SessionCreateParams = applyWithdrawalConsent(buildServiceSessionParams({
      serviceId,
      serviceTitle:    service.title,
      serviceSlug:     service.slug,
      currency,
      userId:          user.id,
      userEmail:       user.email,
      isCompany,
      basePriceCents,
      finalPriceCents,
      couponCode:      appliedCouponCode,
      siteUrl:         cfg.siteUrl,
      taxProfile,
      lang:            siteLang(language),
      pageLang:        pageLang(language),
    }), consentCheck.consent, cfg.siteUrl);

    // The coupon's use is claimed before the session exists, so that the discount is never given past the limit.
    const claim = await claimCoupon(supabase, couponRowId);
    if (!claim.ok) return json({ error: claim.error, code: claim.code }, claim.status);
    const session = await ops.createCheckoutSession(sessionParams).catch(async (err) => {
      await claim.release();
      throw err;
    });

    // ── 8. Save the pending purchase and the payment row in the audit log ──────────
    // Both must be saved before the link is handed out: the webhook marks them as paid.
    const saved = await saveCheckoutOrAbandon(supabase, {
      sessionId: session.id,
      expire: (id) => ops.expireCheckoutSession(id),
      releaseCoupon: claim.release,
      steps: [
        { table: 'service_purchases', save: () => supabase.from('service_purchases').insert({
          service_id:        serviceId,
          user_id:           user.id,
          stripe_session_id: session.id,
          payment_status:    'pending',
        }) },
        { table: 'payments', save: () => insertWithCouponId(supabase, 'payments', {
          user_id:                user.id,
          service_id:             serviceId,
          stripe_session_id:      session.id,
          currency:               currency.toUpperCase(),
          purchase_type:          'service',
          status:                 'pending',
          user_email:             user.email ?? null,
          // Charged amount (incl. added VAT for companies) and customer type.
          ...servicePendingPaymentFields({ finalPriceCents, basePriceCents, discountCents, couponCode: appliedCouponCode, couponId: couponRowId, isCompany, taxProfile }),
          // The account the payment was made on: the refund follows it. Omitted = own keys, as before.
          ...(ops.accountId ? { stripe_account_id: ops.accountId } : {}),
        }) },
      ],
    });
    if (!saved) return orderFailed(corsHeaders);

    return json({ url: session.url });

  } catch (err) {
    const platformErr = platformErrorResponse(err, corsHeaders);
    if (platformErr) return platformErr;
    console.error('create-service-checkout-session error:', err);
    return json({ error: String(err), code: 'internal_error' }, 500);
  }
});
