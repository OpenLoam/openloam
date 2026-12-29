import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { resolveCouponId } from '../_shared/couponId.ts';
import { insertWithCouponId } from '../_shared/couponColumn.ts';
import { claimCoupon } from '../_shared/couponClaim.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type Stripe from 'npm:stripe@14';
import { connectionLoader, platformErrorResponse, resolveCheckoutOps } from '../_shared/stripeOps.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { paymentsAllowed, paymentsDisabled } from '../_shared/payments.ts';
import { invoicePending, isInvoicePending } from '../_shared/invoicePending.ts';
import { cohortFull, checkoutExpiresAt, createSessionOrReleaseSeat, releaseSeatReservation, reservedUntilIso } from '../_shared/cohortSeats.ts';
import { orderFailed, saveCheckoutOrAbandon } from '../_shared/checkoutRecords.ts';
import { linkSessionAndClosePrevious } from '../_shared/checkoutSessionLink.ts';
import { getTaxProfile } from '../_shared/taxProfile.ts';
import { buildCourseSessionParams, courseChargeAmounts } from '../_shared/courseCharge.ts';
import { courseBasePriceCents, parsePurchaseType, validateCourseCoupon } from '../_shared/coursePricing.ts';
import { amountTooSmall } from '../_shared/stripeMinimum.ts';
import { resolveCheckoutAmount } from '../_shared/checkoutAmount.ts';
import { applyWithdrawalConsent, checkWithdrawalConsent, CONSENT_REQUIRED_ERROR } from '../_shared/withdrawalConsent.ts';
import { pageLang, siteLang } from '../_shared/sitePaths.ts';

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
      console.error('[create-checkout-session] Stripe or the platform is not available:', ops.status);
      return ops;
    }

    // ── 2. Read the request body ───────────────────────────────────────────────────
    const { courseId, cohortId, purchaseType = 'course', couponCode, customerType, withdrawalConsent, language } = await req.json();

    if (!courseId || !cohortId) {
      return json({ error: 'courseId och cohortId krävs.', code: 'bad_request' }, 400);
    }
    // Customer type: an unknown value is rejected instead of silently becoming private, so the price is never wrong.
    if (customerType !== undefined && customerType !== 'private' && customerType !== 'company') {
      return json({ error: 'invalid_customer_type' }, 400);
    }
    const isCompany = customerType === 'company';

    // ── 3. Fetch the course from the database ─────────────────────────────────────────
    const { data: course, error: courseErr } = await supabase
      .from('courses')
      .select('id, title, slug, is_published, is_free, price_cents, price_company_cents, coaching_price_cents, coaching_cal_url, currency')
      .eq('id', courseId)
      .single();

    if (courseErr || !course) {
      return json({ error: 'Kursen hittades inte.', code: 'course_not_found' }, 404);
    }

    if (!course.is_published) return json({ error: 'Kursen är inte publicerad.', code: 'course_not_published' }, 400);

    if (course.is_free) {
      return json({ error: 'Gratis kurser använder vanlig anmälan.', code: 'course_is_free' }, 400);
    }

    // ── 4. Check whether the user is already enrolled ─────────────────────────────
    const { data: existing } = await supabase
      .from('enrollments')
      .select('id, payment_status')
      .eq('user_id', user.id)
      .eq('course_id', courseId)
      .maybeSingle();

    if (existing?.payment_status === 'paid') {
      return json({ error: 'Du är redan inskriven i denna kurs.', code: 'already_enrolled' }, 400);
    }

    // An invoice enrollment exists: card purchase must not overwrite it. A clear error code instead of 500.
    if (isInvoicePending(existing?.payment_status)) return invoicePending(corsHeaders);

    // Removed by the course manager: no new payment, access is restored by admin/instructor.
    if (existing?.payment_status === 'removed') {
      return json({ error: 'Din åtkomst till kursen har tagits bort. Kontakta oss om du vill ha tillbaka den.', code: 'enrollment_removed' }, 403);
    }

    // The cohort must belong to the course; otherwise another course's cohort could be checked/used.
    // cohortId is already required above (400), as CoursePage always sends the selected id.
    const { data: cohortRow } = await supabase
      .from('cohorts')
      .select('id, course_id, enrollment_open')
      .eq('id', cohortId)
      .maybeSingle();
    if (!cohortRow || cohortRow.course_id !== courseId) {
      return json({ error: 'invalid_cohort' }, 400);
    }
    if (!cohortRow.enrollment_open) return json({ error: 'cohort_closed' }, 400);

    // ── 5. Compute price and product name ───────────────────────────────────────
    // Companies pay the net price (own company price, otherwise the net from the private price); the tax
    // is added in buildCourseSessionParams. Everything is computed here, the client's amount is never used.
    const taxProfile     = await getTaxProfile(supabase);
    const type           = parsePurchaseType(purchaseType);
    const originalCents  = courseBasePriceCents(course, type, isCompany, taxProfile) ?? 0;
    const currency       = (course.currency ?? 'SEK').toLowerCase();
    const itemName       = type === 'bundle' ? `${course.title} + Coaching` : course.title;

    if (originalCents <= 0) {
      return json({ error: 'Ogiltigt pris.', code: 'invalid_price' }, 400);
    }

    // Payment module off ⇒ no purchases. Free courses do not go through this function.
    if (!(await paymentsAllowed(supabase))) {
      return paymentsDisabled(corsHeaders);
    }

    // Consent to immediate delivery: private purchases require it (companies have no right of withdrawal).
    // After paymentsAllowed so that a disabled module gives 403, before reservation and Stripe.
    const consentCheck = checkWithdrawalConsent({
      isCompany, withdrawalConsent, language, kind: type === 'bundle' ? 'bundle' : 'course',
    });
    if (!consentCheck.ok) return json({ error: CONSENT_REQUIRED_ERROR }, 400);

    // Without a coupon: a price under Stripe's limit is an incorrect price.
    if (!resolveCheckoutAmount({
      originalCents, discountCents: 0, finalCents: originalCents,
      chargedCents: courseChargeAmounts(originalCents, originalCents, isCompany, taxProfile).chargedCents,
      currency, hasCoupon: false,
    }).ok) return amountTooSmall(corsHeaders);

    // ── 6. Validate and apply coupon (if given) ──────────────────────────
    let finalPriceCents  = originalCents;
    let appliedCouponCode: string | null = null;
    let couponRowId: string | null = null;

    const coupon = await validateCourseCoupon(supabase, {
      code: couponCode, courseId, purchaseType: type, baseCents: originalCents, isCompany,
    });
    if (coupon && !coupon.ok) {
      return json({ error: coupon.error, code: coupon.errorCode }, coupon.status);
    }

    if (coupon?.ok) {
      const trimmedCode = coupon.code;
      finalPriceCents = coupon.finalPriceCents;

      // Stripe's minimum amount: a coupon that leaves 0 < charged amount (incl. added company tax) < limit
      // ⇒ free purchase. Stripe gets the final price as the line amount, so price 0 goes the same way as a 100 % coupon.
      // Before reservation, Stripe session and coupon count.
      const amount = resolveCheckoutAmount({
        originalCents, discountCents: originalCents - finalPriceCents, finalCents: finalPriceCents,
        chargedCents: courseChargeAmounts(originalCents, finalPriceCents, isCompany, taxProfile).chargedCents,
        currency, hasCoupon: true,
      });
      if (!amount.ok) return amountTooSmall(corsHeaders);
      finalPriceCents = amount.finalPriceCents;

      // The coupon id for the counter comes from validate_coupon (the same row that was validated, never a removed
      // row with the same code). No Stripe coupon/promotion code: the discount is computed by
      // the platform and Stripe gets the finished final price.
      const resolvedId = await resolveCouponId(supabase, trimmedCode, coupon.couponId);
      if (!resolvedId) {
        return json({ error: 'Kupongkod hittades inte.', code: 'coupon_invalid' }, 400);
      }
      couponRowId = resolvedId;

      appliedCouponCode = trimmedCode;
    }

    // ── 7. Create the Stripe Checkout Session ─────────────────────────────
    // The tax profile: default = the price incl. 25 % VAT (as before).
    const sessionParams: Stripe.Checkout.SessionCreateParams = applyWithdrawalConsent(buildCourseSessionParams({
      itemName,
      currency,
      userId: user.id,
      userEmail: user.email,
      courseId,
      cohortId,
      purchaseType: type,
      basePriceCents: originalCents,
      finalPriceCents,
      couponCode: appliedCouponCode,
      courseSlug: course.slug,
      siteUrl: cfg.siteUrl,
      taxProfile,
      isCompany,
      lang: siteLang(language),
      pageLang: pageLang(language),
    }), consentCheck.consent, cfg.siteUrl);
    const charge = courseChargeAmounts(originalCents, finalPriceCents, isCompany, taxProfile);

    // ── 7b. Reserve a seat ───────────────────────────────
    // Atomic in the database (locks the cohort row): full ⇒ 403 cohort_full before payment, otherwise the seat is held
    // for the buyer until exactly the same time as the Stripe session expires so that nobody else manages to pay for it.
    // Creates/updates the buyer's pending row; stripe_session_id is set below.
    const expiresAt = checkoutExpiresAt();
    const { data: enrollmentId, error: reserveErr } = await supabase.rpc('reserve_cohort_seat', {
      p_user: user.id,
      p_course: courseId,
      p_cohort: cohortId,
      p_purchase_type: type,
      p_until: reservedUntilIso(expiresAt),
    });
    if (reserveErr) {
      if (reserveErr.hint === 'cohort_full') return cohortFull(corsHeaders);
      if (reserveErr.hint === 'not_reservable') {
        // Race: an invoice enrollment was created after the status check above.
        const { data: now } = await supabase.from('enrollments').select('payment_status')
          .eq('user_id', user.id).eq('course_id', courseId).maybeSingle();
        if (isInvoicePending(now?.payment_status)) return invoicePending(corsHeaders);
      }
      if (reserveErr.hint === 'cohort_mismatch') return json({ error: 'invalid_cohort' }, 400);
      console.error('[create-checkout-session] reserve_cohort_seat misslyckades:', reserveErr);
      return json({ error: 'Kunde inte reservera plats.', code: 'seat_reservation_failed' }, 500);
    }

    // The session expires at the same time as the reservation (Stripe requires at least 30 min).
    sessionParams.expires_at = expiresAt;

    const releaseSeat = () => releaseSeatReservation(supabase, enrollmentId, reservedUntilIso(expiresAt));
    // The coupon's use is claimed before the session exists, so that the discount is never given past the limit.
    const claim = await claimCoupon(supabase, couponRowId);
    if (!claim.ok) {
      const { error: seatErr } = await releaseSeat();
      if (seatErr) console.error('[create-checkout-session] the seat could not be released:', seatErr);
      return json({ error: claim.error, code: claim.code }, claim.status);
    }
    // Errors from Stripe or the platform release the coupon and the reservation immediately and are rethrown.
    const session: Stripe.Checkout.Session = await createSessionOrReleaseSeat(
      () => ops.createCheckoutSession(sessionParams),
      async () => { await claim.release(); await releaseSeat(); },
    );

    // ── 8. Save the payment row in the audit log and link the session to the reserved pending row ─
    // Both must be saved before the link is handed out: the webhook marks them as paid. The payment row
    // comes first: if it fails the enrollment still points at the buyer's previous session, which stays open and can
    // be paid. It no longer holds a seat (this attempt took over the reservation, which is released); the webhook
    // always lets a completed payment through.
    // coupon_id lets the release hit exactly the row that was counted up (see couponColumn.ts).
    const saved = await saveCheckoutOrAbandon(supabase, {
      sessionId: session.id,
      expire: (id) => ops.expireCheckoutSession(id),
      release: releaseSeat,
      releaseCoupon: claim.release,
      steps: [
        { table: 'payments', save: () => insertWithCouponId(supabase, 'payments', {
          user_id:                user.id,
          course_id:              courseId,
          stripe_session_id:      session.id,
          amount_cents:           charge.chargedCents, // = Stripe's line amount (company incl. added tax)
          currency:               currency.toUpperCase(),
          purchase_type:          type,
          status:                 'pending',
          user_email:             user.email ?? null,
          coupon_code:            appliedCouponCode,
          coupon_id:              appliedCouponCode ? couponRowId : null,
          discount_cents:         charge.discountCents,
          original_amount_cents:  appliedCouponCode ? charge.originalCents : null,
          customer_type:          isCompany ? 'company' : 'private',
          // The account the payment was made on: the refund follows it. Omitted = own keys, as before.
          ...(ops.accountId ? { stripe_account_id: ops.accountId } : {}),
        }) },
        // The buyer's previous payment page is closed, so that only the latest choice can be paid.
        { save: () => linkSessionAndClosePrevious(supabase, enrollmentId, session.id, (id) => ops.expireCheckoutSession(id)) },
      ],
    });
    if (!saved) return orderFailed(corsHeaders);

    return json({ url: session.url });

  } catch (err) {
    // Platform down or rejected: the reservation is already released above.
    const platformErr = platformErrorResponse(err, corsHeaders);
    if (platformErr) return platformErr;
    console.error('create-checkout-session error:', err);
    return json({ error: String(err), code: 'internal_error' }, 500);
  }
});
