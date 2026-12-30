// verify_jwt: false (handled by the function internally via supabase.auth.getUser)
// Invoice order for company customers (services and courses). No Stripe: the seller invoices
// himself and marks the invoice as paid in admin. Price and coupon are computed here, never by the client.
// Body: { serviceId } or { courseId, cohortId, purchaseType? }, plus { company, domesticConfirmed, couponCode? }.
import { readNotifySettings } from '../_shared/notifySettings.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { resolveCouponId } from '../_shared/couponId.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig } from '../_shared/config.ts';
import { adminMailLang, EMAIL_TEXT, emailLang, fill } from '../_shared/emailI18n.ts';
import { sendMail } from '../_shared/mail.ts';
import { paymentsAllowed, paymentsDisabled } from '../_shared/payments.ts';
import { getTaxProfile, taxName } from '../_shared/taxProfile.ts';
import { serviceBasePriceCents, validateServiceCoupon } from '../_shared/servicePricing.ts';
import {
  courseCompanyBasePriceCents, enrollmentBlocksInvoice, invoiceOrderErrorResponse, parsePurchaseType, validateCourseCoupon,
} from '../_shared/coursePricing.ts';
import { siteUrlFor } from '../_shared/sitePaths.ts';
import {
  adminInvoiceMailHtml, buyerInvoiceMailHtml, buyerInvoiceMailSubject, invoiceAmounts, validateInvoiceDetails,
} from '../_shared/invoiceOrder.ts';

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
    // ── 1. Verify the user's JWT ──────────────────────────────────────────
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return json({ error: 'Inte autentiserad.', code: 'unauthorized' }, 401);

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''));
    if (authErr || !user) return json({ error: 'Ogiltig session.', code: 'session_expired' }, 401);

    // ── 2. Payment module off ⇒ the site sells nothing ───────────────────
    if (!(await paymentsAllowed(supabase))) return paymentsDisabled(corsHeaders);

    // ── 3. Read and validate the body ──────────────────────────────────────────────
    const body = await req.json().catch(() => ({}));
    const { serviceId, courseId, cohortId, purchaseType, couponCode, company, domesticConfirmed } = body ?? {};
    const isCourse = typeof courseId === 'string' && courseId !== '';
    if (!isCourse && (typeof serviceId !== 'string' || !serviceId)) return json({ error: 'serviceId eller courseId krävs.', code: 'bad_request' }, 400);
    if (isCourse && (typeof cohortId !== 'string' || !cohortId)) return json({ error: 'courseId och cohortId krävs.', code: 'bad_request' }, 400);

    const taxProfile = await getTaxProfile(supabase);

    // Invoice is only sold to companies in the seller's own country (decision 2026-12-01).
    if (domesticConfirmed !== true) return json({ error: 'company_not_domestic' }, 400);
    const parsed = validateInvoiceDetails(company, taxProfile);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const details = parsed.details;

    // ── 4. The item and the price (same logic as the card purchase) ───────────────────────
    let itemTitle = '';
    let currency = 'SEK';
    let baseCents: number | null = null;
    let type: 'course' | 'bundle' = 'course';
    let courseSlug = '';

    if (isCourse) {
      const { data: course } = await supabase
        .from('courses')
        .select('id, title, slug, price_cents, price_company_cents, coaching_price_cents, currency, is_free, is_published')
        .eq('id', courseId)
        .maybeSingle();
      if (!course) return json({ error: 'Kursen hittades inte.', code: 'course_not_found' }, 404);
      if (!course.is_published) return json({ error: 'Kursen är inte publicerad.', code: 'course_not_published' }, 400);
      // Free courses go through the ordinary enrollment.
      if (course.is_free) return json({ error: 'Gratis kurser använder vanlig anmälan.', code: 'course_is_free' }, 400);

      // A clear response before the price calculation; the database (create_course_invoice_order) is the deciding check.
      const { data: existing } = await supabase
        .from('enrollments').select('payment_status').eq('user_id', user.id).eq('course_id', courseId).maybeSingle();
      const blocked = enrollmentBlocksInvoice(existing?.payment_status);
      if (blocked === 'already_enrolled') return json({ error: 'Du är redan inskriven i denna kurs.', code: 'already_enrolled' }, 400);
      if (blocked === 'enrollment_removed') {
        return json({ error: 'Din åtkomst till kursen har tagits bort. Kontakta oss om du vill ha tillbaka den.', code: 'enrollment_removed' }, 403);
      }

      // The cohort must belong to the course (as create-checkout-session).
      const { data: cohortRow } = await supabase.from('cohorts').select('id, course_id, enrollment_open').eq('id', cohortId).maybeSingle();
      if (!cohortRow || cohortRow.course_id !== courseId) return json({ error: 'invalid_cohort' }, 400);
      if (!cohortRow.enrollment_open) return json({ error: 'cohort_closed' }, 400);

      courseSlug = course.slug;
      type = parsePurchaseType(purchaseType);
      itemTitle = type === 'bundle' ? `${course.title} + Coaching` : course.title;
      currency = (course.currency ?? 'SEK').toUpperCase();
      baseCents = courseCompanyBasePriceCents(course, type, taxProfile);
      if (!baseCents) return json({ error: 'Kursen har inget betalningspris.', code: 'invalid_price' }, 400);
    } else {
      const { data: service } = await supabase
        .from('services')
        .select('id, title, price_cents, price_company_cents, currency, is_published, allow_multiple_purchases')
        .eq('id', serviceId)
        .maybeSingle();
      if (!service) return json({ error: 'Tjänsten hittades inte.', code: 'service_not_found' }, 404);
      if (!service.is_published) return json({ error: 'Tjänsten är inte publicerad.', code: 'service_not_published' }, 400);
      itemTitle = service.title;
      currency = (service.currency ?? 'SEK').toUpperCase();
      baseCents = serviceBasePriceCents(service, true, taxProfile);
      if (!baseCents) return json({ error: 'Tjänsten har inget betalningspris.', code: 'invalid_price' }, 400);
    }

    // ── 5. Coupon ───────────────────────────────
    const coupon = isCourse
      ? await validateCourseCoupon(supabase, { code: couponCode, courseId, purchaseType: type, baseCents })
      : await validateServiceCoupon(supabase, { code: couponCode, serviceId, baseCents, isCompany: true });
    if (coupon && !coupon.ok) return json({ error: coupon.error, code: coupon.errorCode }, coupon.status);

    const discountCents = coupon?.ok ? coupon.discountCents : 0;
    const netCents      = coupon?.ok ? coupon.finalPriceCents : baseCents;
    // Nothing to invoice (100 % coupon) ⇒ the purchase goes as usual via the checkout, which registers it as free.
    if (netCents <= 0) return json({ error: 'nothing_to_invoice' }, 400);
    const appliedCode = coupon?.ok ? coupon.code : null;

    // ── 6. Create the row (service_role; users can never create invoiced themselves) ──
    const amounts  = invoiceAmounts(netCents, taxProfile);
    // Shown to the admin in the list of invoices. The buyer's email has the name in the buyer's language.
    const taxLabel = taxName(taxProfile, adminMailLang());
    const common = {
      p_company_name: details.companyName, p_org_nr: details.orgNr, p_address: details.address,
      p_email: details.email, p_reference: details.reference || null, p_country: taxProfile.country,
      p_net_cents: amounts.netCents, p_tax_rate: amounts.taxRate, p_tax_cents: amounts.taxCents,
      p_tax_name: taxLabel, p_coupon_code: appliedCode, p_discount_cents: discountCents,
    };

    // Double-purchase check, capacity and insert happen atomically in the RPC (advisory lock per user + item).
    const { data: purchaseId, error: insErr } = isCourse
      ? await supabase.rpc('create_course_invoice_order', {
        p_user: user.id, p_course: courseId, p_cohort: cohortId, p_purchase_type: type, p_currency: currency, ...common,
      })
      : await supabase.rpc('create_service_invoice_order', {
        p_user: user.id, p_service: serviceId, p_currency: currency, ...common,
      });
    if (insErr || !purchaseId) {
      const mapped = isCourse ? invoiceOrderErrorResponse(insErr?.hint) : null;
      if (mapped) return json({ error: mapped.error }, mapped.status);
      if (insErr?.message?.includes('already_purchased')) return json({ error: 'Du har redan köpt denna tjänst.', code: 'already_purchased' }, 400);
      console.error(`create_${isCourse ? 'course' : 'service'}_invoice_order error:`, insErr);
      return json({ error: 'Kunde inte registrera beställningen. Försök igen.', code: 'order_failed' }, 500);
    }
    const purchase = { id: purchaseId as string };

    // Undo the order (the coupon was not counted up yet, so nothing to release): the service row and the course
    // invoice are removed, since the order was never confirmed to anyone. The enrollment is marked 'cancelled' (the
    // row may have existed before and is reused on a new purchase).
    // Exactly this order's invoice is deleted: as soon as the enrollment is cancelled the buyer can order again,
    // and earlier invoices of the same enrollment are kept. Therefore it is read first, while the enrollment is still
    // 'invoiced' and no other order can be placed, and deleted only if the enrollment really was cancelled here.
    // Without the column id (migration 20261226130000 not run) an enrollment has only one invoice.
    const undoOrder = async () => {
      if (isCourse) {
        const { data: invoice, error: readErr } = await supabase.from('enrollment_invoices').select('*')
          .eq('enrollment_id', purchase.id).is('cancelled_at', null).maybeSingle();
        const { data: undone, error: cancelErr } = await supabase.from('enrollments').update({ payment_status: 'cancelled' })
          .eq('id', purchase.id).eq('payment_status', 'invoiced').select('id');
        if (readErr || cancelErr) console.error('undoOrder (course):', readErr ?? cancelErr);
        if (invoice && undone?.length) {
          const { error: delErr } = await supabase.from('enrollment_invoices').delete()
            .eq(invoice.id ? 'id' : 'enrollment_id', invoice.id ?? purchase.id);
          if (delErr) console.error('undoOrder (course invoice):', delErr);
        }
      } else {
        await supabase.from('service_purchases').delete().eq('id', purchase.id).eq('payment_status', 'invoiced');
      }
    };

    // The coupon counter is incremented only after a successful insert. If the limit is reached (null) the order is taken back;
    // if anything else throws after the increment the coupon is released and the order is taken back.
    if (appliedCode) {
      let incremented = false;
      let releaseId: string | null = null; // set only when coupon_id has been saved (then the release function also exists)
      try {
        // Id from validate_coupon (the same row that was validated, never a removed row with the same code).
        const couponId = coupon?.ok ? await resolveCouponId(supabase, appliedCode, coupon.couponId) : null;
        if (!couponId) {
          await undoOrder();
          return json({ error: 'Kupongkod hittades inte.', code: 'coupon_invalid' }, 400);
        }
        {
          const { data: newCount, error: incrErr } = await supabase.rpc('_increment_coupon_uses', { p_coupon_id: couponId });
          if (incrErr) {
            console.error('_increment_coupon_uses error (icke-kritiskt):', incrErr);
          } else if (newCount === null) {
            await undoOrder();
            return json({ error: 'Kuponggränsen har nåtts.', code: 'coupon_limit_reached' }, 400);
          } else {
            incremented = true;
            // The coupon's id on the order: cancellation then releases exactly that row. Without the column
            // (migration not run) the update fails harmlessly and the release happens by code.
            // A cancelled invoice of the same enrollment keeps its own coupon.
            const { error: idErr } = isCourse
              ? await supabase.from('enrollment_invoices').update({ coupon_id: couponId }).eq('enrollment_id', purchase.id).is('cancelled_at', null)
              : await supabase.from('service_purchases').update({ coupon_id: couponId }).eq('id', purchase.id);
            if (idErr) console.error('coupon_id on the invoice order (not critical):', idErr);
            else releaseId = couponId;
          }
        }
      } catch (e) {
        console.error('coupon counter (invoice):', e);
        await undoOrder();
        if (incremented) {
          await (releaseId
            ? supabase.rpc('_decrement_coupon_uses_by_id', { p_coupon_id: releaseId })
            : supabase.rpc('_decrement_coupon_uses', { p_code: appliedCode }));
        }
        return json({ error: 'Kunde inte registrera beställningen. Försök igen.', code: 'order_failed' }, 500);
      }
    }

    // ── 7. Side effects: save the details on the profile and send mail. Errors do not stop the order. ──
    try {
      const { error: profErr } = await supabase.from('profiles').update({
        company_name:      details.companyName,
        company_org_nr:    details.orgNr,
        invoice_address:   details.address,
        invoice_email:     details.email,
        invoice_reference: details.reference || null,
      }).eq('id', user.id);
      if (profErr) console.error('profil-uppdatering (faktura):', profErr);
    } catch (e) {
      console.error('profil-uppdatering (faktura):', e);
    }

    try {
      const cfg = await getSiteConfig();
      const mailInput = {
        itemTitle, kind: isCourse ? 'course' as const : 'service' as const, buyerEmail: user.email ?? '', details, amounts, taxName: taxLabel,
        currency, couponCode: appliedCode,
        ...(isCourse ? { accessUrl: `${cfg.siteUrl}/app/kurs/${courseSlug}` } : {}),
      };
      const adminEmail = (await readNotifySettings(supabase)).admin_email?.trim();
      if (adminEmail) {
        const a = EMAIL_TEXT[adminMailLang()].admin;
        await sendMail({
          from: `${a.sender} <${cfg.senderEmail}>`,
          to: adminEmail,
          subject: fill(a.invoiceSubject, { title: itemTitle, who: details.companyName }),
          html: adminInvoiceMailHtml(mailInput),
        });
      }
      if (user.email) {
        // The buyer's mail follows the profile's language (unknown ⇒ Swedish where installed); the tax name in the same language.
        const { data: langRow } = await supabase
          .from('profiles').select('preferred_language').eq('id', user.id).maybeSingle();
        const lang = emailLang(langRow?.preferred_language);
        await sendMail({
          from: cfg.from,
          to: user.email,
          subject: buyerInvoiceMailSubject(lang, itemTitle),
          html: buyerInvoiceMailHtml({
            ...mailInput, siteName: cfg.siteName, lang, taxName: taxName(taxProfile, lang),
            // The buyer's link in the buyer's language (the admin mail keeps the Swedish address)
            ...(isCourse ? { accessUrl: siteUrlFor(cfg.siteUrl, 'appCourse', lang, courseSlug) } : {}),
          }),
        });
      }
    } catch (e) {
      console.error('email (invoice order):', e);
    }

    return json({ ok: true, purchaseId: purchase.id });
  } catch (err) {
    console.error('create-invoice-order error:', err);
    return json({ error: String(err), code: 'internal_error' }, 500);
  }
});
