// Handling of a verified Stripe event, extracted from index.ts (stage 1 of Stripe Connect).
// No behavior change: the code is moved unchanged. Signature verification and the Supabase client
// remain created in index.ts, so that the same handler can later be called for forwarded events.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type Stripe from 'npm:stripe@14';
import { getSiteConfig } from '../_shared/config.ts';
import { sendMail } from '../_shared/mail.ts';
import { escapeHtml } from '../_shared/escapeHtml.ts';
import { emailLang, pickLanguage } from '../_shared/emailI18n.ts';
import { buildCoursePurchaseEmail } from '../_shared/courseEmails.ts';
import { consentFromMetadata, insertReceiptNotice, receiptNotice, type ConsentLang } from '../_shared/withdrawalConsent.ts';
import { insertSellerBlock } from '../_shared/sellerInfo.ts';
import { sendPaidEventConfirmation } from './eventReceipt.ts';
import { buildServiceConfirmationEmail } from '../_shared/emailTemplates.ts';
import { releaseCoupon } from '../_shared/coupon.ts';
import { ASYNC_PAYMENT_RESERVATION_DAYS } from '../_shared/cohortSeats.ts';
import { failPendingSession, fulfilPaidSession, grantsAccess, missingMetadataStatus, type FulfilContext, type SessionLike } from './fulfil.ts';
import { applyEarlyRefund, handleRefundEvent, hasEarlyRefund } from './refund.ts';
import { handleInstructorStatementSession, isInstructorStatementSession, type StatementDb } from './instructorStatement.ts';
import { contentLang, siteUrlFor } from '../_shared/sitePaths.ts';

/** Handles an already verified event and responds as the webhook always has. */
export async function handleStripeEvent(event: Stripe.Event, supabase: SupabaseClient): Promise<Response> {
  const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  // ── 2. Handle charge.refunded (refund from the Stripe dashboard) ──────
  // Stripe sends 'refund.created' (newer API) or 'charge.refunded' (older)
  if (event.type === 'refund.created' || event.type === 'charge.refunded') {
    // refund.created: event.data.object is a Refund object with payment_intent
    // charge.refunded: event.data.object is a Charge object with payment_intent
    const obj = event.data.object as { payment_intent?: string | Stripe.PaymentIntent | null };
    const piId = typeof obj.payment_intent === 'string'
      ? obj.payment_intent
      : (obj.payment_intent as Stripe.PaymentIntent | null)?.id ?? null;

    if (piId) await handleRefundEvent(supabase, event.id, piId);

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── 3. Ignore other event types ──────────────────────────────────────────
  const SESSION_EVENTS = [
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
    'checkout.session.expired',
  ];
  if (!SESSION_EVENTS.includes(event.type)) {
    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const session = event.data.object as Stripe.Checkout.Session;

  // ── 3a. Instructor fees: a branch of its own, never touches the course/service/event flow ─
  if (isInstructorStatementSession(session as unknown as SessionLike)) {
    return handleInstructorStatementSession(event.type, session as unknown as SessionLike, supabase as unknown as StatementDb);
  }

  const { user_id, course_id, service_id, cohort_id, event_id, event_date, purchase_type } = session.metadata ?? {};

  if (!user_id || (!course_id && !service_id && !event_id)) {
    const status = missingMetadataStatus(event.type);
    console.error('Missing metadata in session:', session.id, 'event:', event.type, '→', status);
    return status === 200
      ? new Response(JSON.stringify({ received: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      : new Response('Missing required metadata', { status });
  }

  const ok = () => new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

  // ── 3b. Delayed payment failed: clean up pending rows ───────────────
  if (event.type === 'checkout.session.async_payment_failed') {
    const failed = await failPendingSession(supabase, {
      session: session as unknown as SessionLike,
      userId: user_id, courseId: course_id, serviceId: service_id, eventId: event_id, eventDate: event_date,
    });
    await releaseCoupon(supabase, failed);
    return ok();
  }

  // ── 3b2. The session expired without payment: clean up abandoned pending rows ──
  if (event.type === 'checkout.session.expired') {
    const failed = await failPendingSession(supabase, {
      session: session as unknown as SessionLike,
      userId: user_id, courseId: course_id, serviceId: service_id, eventId: event_id, eventDate: event_date,
    }, 'expired');
    await releaseCoupon(supabase, failed);
    return ok();
  }

  // ── 3c. completed but not yet paid (delayed payment method): give no access ─
  // The rows are already `pending` since checkout was created. `async_payment_succeeded`
  // (or `async_payment_failed`) follows later.
  if (!grantsAccess(session)) {
    console.log('[stripe-webhook] session', session.id, 'payment_status =', session.payment_status, '— waiting for async_payment_*');
    // Hold the seat: extend the reservation so nobody else takes it before the payment lands.
    // Logging only on error; the response is never changed.
    try {
      const { error: holdErr } = await supabase
        .from('enrollments')
        .update({ seat_reserved_until: new Date(Date.now() + ASYNC_PAYMENT_RESERVATION_DAYS * 86_400_000).toISOString() })
        .eq('stripe_session_id', session.id)
        .eq('payment_status', 'pending');
      if (holdErr) console.error('[stripe-webhook] could not extend the seat reservation:', holdErr);
    } catch (holdErr) {
      console.error('[stripe-webhook] could not extend the seat reservation:', holdErr);
    }
    return ok();
  }

  const paymentIntentId = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : (session.payment_intent as Stripe.PaymentIntent | null)?.id ?? null;

  const amountPaid    = session.amount_total ?? 0;
  const currency      = (session.currency ?? 'sek').toUpperCase();
  const paidAt        = new Date().toISOString();
  const customerEmail = session.customer_details?.email ?? session.customer_email ?? null;

  const ctx: FulfilContext = {
    session: session as unknown as SessionLike,
    userId: user_id, courseId: course_id, serviceId: service_id, eventId: event_id, eventDate: event_date,
    amountPaid, currency, paidAt, paymentIntentId, customerEmail,
  };

  // Already refunded: the purchase is recorded, but the buyer gets no confirmation of it.
  // A failed lookup must not stop the purchase; it is asked again below.
  const refundedBefore = await hasEarlyRefund(supabase, paymentIntentId).catch((err) => {
    console.error('[stripe-webhook] could not look for an early refund:', err);
    return false;
  });

  await fulfilPaidSession(supabase, ctx, refundedBefore ? { onEventPaid: () => {}, onPurchasePaid: async () => {} } : {
    // Admin notification for a paid event signup (first time only)
    onEventPaid: async () => {
      const { data: evRow } = await supabase
        .from('events')
        .select('title')
        .eq('id', event_id)
        .maybeSingle();
      fetch(`${SUPABASE_URL}/functions/v1/admin-notify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'new_event_signup',
          payload: {
            event_title: evRow?.title ?? event_id,
            event_id,
            event_date,
            user_id,
            user_email: customerEmail ?? '',
          },
        }),
      }).catch(e => console.error('admin-notify (event_signup):', e));

      // Confirmation to the participant: the same template as for free signups. Only runs for the
      // delivery that claimed the signup, never throws and never stops the fulfilment.
      await sendPaidEventConfirmation(
        { db: supabase, getConfig: getSiteConfig, send: sendMail },
        { userId: user_id, eventId: event_id, eventDate: event_date, metadata: session.metadata, customerEmail },
      );
    },
    // Confirmation mail + admin notification (first time only)
    onPurchasePaid: async () => {
    // ── 6. Send confirmation mail via Resend ──────────────────────────────────
    try {
      // Config is fetched only here: a missing SITE_URL may only stop the mail, never
      // the registration/refund above (otherwise 500 → no registration, Stripe retries).
      const cfg = await getSiteConfig();

      const profileRes = await supabase
        .from('profiles')
        .select('name, email, unsubscribe_token, preferred_language')
        .eq('id', user_id)
        .single();

      const profile   = profileRes.data;
      const unsubUrl  = cfg.siteUrl + '/unsubscribe?token=' + profile?.unsubscribe_token;

      if (profile?.email) {
        let subject = '';
        let html    = '';
        let mailLang: ConsentLang = 'sv'; // language of the mail, used for the withdrawal consent notice

        if (service_id) {
          // ── Service confirmation ──────────────────────────────────────────────
          const { data: service } = await supabase
            .from('services')
            .select('title, slug, booking_url, cal_link_company')
            .eq('id', service_id)
            .single();

          if (service) {
            const customerType = session.metadata?.customer_type ?? 'private';
            const bookingUrl = customerType === 'company' && service.cal_link_company
              ? service.cal_link_company
              : service.booking_url;
            // The recipient's language (the profile), otherwise the site's default language
            const lang = pickLanguage({ preferred: profile?.preferred_language, siteDefault: cfg.defaultLanguage });
            const serviceUrl = siteUrlFor(cfg.siteUrl, 'services', lang, service.slug) + '?payment=success';
            const mail = buildServiceConfirmationEmail({
              lang, site: cfg, firstName: profile?.name?.split(' ')[0] ?? null,
              serviceTitle: service.title, bookingUrl, serviceUrl, unsubUrl,
            });
            subject = mail.subject;
            html = mail.html;
            mailLang = contentLang(lang);

            // Admin notification
            fetch(`${SUPABASE_URL}/functions/v1/admin-notify`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                type: 'new_enrollment',
                payload: {
                  course_name:   service.title,
                  course_id:     service_id,
                  user_email:    customerEmail ?? '',
                  amount_cents:  String(amountPaid),
                  currency,
                  coupon_code:   '',
                  purchase_type: 'service',
                },
              }),
            }).catch(e => console.error('admin-notify (service):', e));
          }
        } else if (course_id) {
          // ── Course confirmation (existing logic) ──────────────────────────────
          const { data: course } = await supabase
            .from('courses')
            .select('title, slug, coaching_cal_url, language')
            .eq('id', course_id)
            .single();

          if (course) {
            const isBundle     = purchase_type === 'bundle';
            // The mail follows the course's language (courses.language)
            mailLang           = contentLang(emailLang(course.language));
            const mail         = buildCoursePurchaseEmail({ course, name: profile?.name, isBundle, unsubUrl }, cfg);
            subject = mail.subject;
            html = mail.html;


            fetch(`${SUPABASE_URL}/functions/v1/admin-notify`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                type: 'new_enrollment',
                payload: {
                  course_name:   course.title,
                  course_id,
                  user_email:    customerEmail ?? '',
                  amount_cents:  String(amountPaid),
                  currency,
                  coupon_code:   session.metadata?.coupon_code ?? '',
                  purchase_type: purchase_type ?? 'course',
                },
              }),
            }).catch(e => console.error('admin-notify (new_enrollment):', e));
          }
        }

        // Confirms the consent to immediate delivery given at checkout. Pure string work; any
        // problem leaves the mail as it was and never stops the fulfilment.
        if (subject && html) {
          try {
            const notice = receiptNotice(consentFromMetadata(session.metadata), mailLang);
            if (notice) html = insertReceiptNotice(html, notice, escapeHtml);
          } catch (e) {
            console.error('withdrawal consent notice:', e);
          }
        }

        // Seller details on the receipt: name, address, org. number and VAT number when filled in.
        if (subject && html) {
          try {
            html = insertSellerBlock(html, {
              name: cfg.ownerName, address: cfg.ownerAddress, orgNr: cfg.ownerOrgNr, vatNr: cfg.ownerVatNr,
            }, mailLang, escapeHtml);
          } catch (e) {
            console.error('seller details:', e);
          }
        }

        if (subject && html) {
          const emailRes = await sendMail({ from: cfg.from, to: profile.email, subject, html });
          if (!emailRes.ok) {
            console.error('Resend error:', emailRes.bodyText);
          }
        }
      }
    } catch (emailErr) {
      console.error('Failed to send confirmation email / admin notify:', emailErr);
    }
    },
  });

  // Asked again, since the refund can have arrived while the purchase was being recorded.
  if (paymentIntentId && (refundedBefore || await hasEarlyRefund(supabase, paymentIntentId))) {
    await applyEarlyRefund(supabase, paymentIntentId);
  }

  return ok();
}
