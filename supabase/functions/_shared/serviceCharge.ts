import { escapeHtml } from './escapeHtml.ts';
import { serviceChargeCents, stripeCheckoutTax, type TaxProfile } from './taxProfile.ts';
import { adminMailLang, EMAIL_TEXT } from './emailI18n.ts';
import { siteUrlFor, type SiteLang } from './sitePaths.ts';

/**
 * The amount (minor units) that the service checkout sends to Stripe as the line amount.
 *
 * The coupon discount is only computed by the platform (`validate_coupon`, rounds down) and Stripe gets the
 * finished final price (+ added VAT for companies). No `discounts`/promotion codes: Stripe's
 * own percentage rounding could then differ by 1 öre from what was shown, and list price + discount gave a double discount.
 * Fixed amount and percentage are treated the same, private and company.
 */
export function serviceLineAmountCents(finalPriceCents: number, isCompany: boolean, p: TaxProfile): number {
  return serviceChargeCents(finalPriceCents, isCompany, p);
}

/**
 * The fields in the pending `payments` row for a service purchase. `amount_cents` is what Stripe
 * actually charges (incl. added VAT for companies), the same basis as the course checkout.
 * Where the checkout itself adds the VAT (mode "prices incl. tax", company, tax applies),
 * `original_amount_cents` is raised with the same surcharge as the charged amount and `discount_cents`
 * is the difference to the charged amount, so that original − discount = charged exactly (100 000 − 10 000 =
 * 90 000). Private purchases are already incl. VAT and unchanged. In mode "prices excl. tax" and with no
 * tax the amounts are on the price list basis; in the former Stripe adds the tax and the webhook recomputes
 * all three amounts (`serviceTaxBasisPatch` in `stripe-webhook/serviceAmounts.ts`).
 */
export function servicePendingPaymentFields(i: {
  finalPriceCents: number;
  basePriceCents: number;
  discountCents: number;
  couponCode: string | null;
  /** The coupon's id: the release happens by id, the code is a fallback for rows without an id. */
  couponId?: string | null;
  isCompany: boolean;
  taxProfile: TaxProfile;
}) {
  const charged = serviceLineAmountCents(i.finalPriceCents, i.isCompany, i.taxProfile);
  const original = serviceLineAmountCents(i.basePriceCents, i.isCompany, i.taxProfile);
  // Only when the surcharge was made here (original and charged on a different basis than the price list).
  const grossed = original !== i.basePriceCents || charged !== i.finalPriceCents;
  return {
    amount_cents: charged,
    customer_type: i.isCompany ? 'company' : 'private',
    coupon_code: i.couponCode,
    coupon_id: i.couponCode ? (i.couponId ?? null) : null,
    discount_cents: grossed ? original - charged : i.discountCents,
    original_amount_cents: i.couponCode ? original : null,
  };
}

/** The admin mail on a free service purchase (100 % coupon). Title, email and code are escaped. */
export function freeServiceAdminEmailHtml(serviceTitle: string, userEmail: string | undefined, amountStr: string, couponCode: string | null): string {
  const t = EMAIL_TEXT[adminMailLang()].admin;
  return `<h2 style="margin:0 0 16px">${t.freeServiceHeading}</h2>
<table style="border-collapse:collapse">
  <tr><td style="padding:4px 12px 4px 0;color:#6b7280">${t.service}</td><td>${escapeHtml(serviceTitle)}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#6b7280">${t.buyer}</td><td>${escapeHtml(userEmail ?? '')}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#6b7280">${t.amount}</td><td>${escapeHtml(amountStr)}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#6b7280">${t.coupon}</td><td>${couponCode ? escapeHtml(couponCode) : '–'}</td></tr>
</table>`;
}

function formatAmount(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('sv-SE', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2).replace('.', ',')} ${currency.toUpperCase()}`;
  }
}

/**
 * Line text for the receipt and Checkout when a coupon is used. Stripe sees no discount (see above), so without
 * this text neither the code nor the list price is visible to the buyer. The amounts are on the same basis as
 * the line amount (incl. added VAT for companies).
 */
export function serviceCouponDescription(
  couponCode: string,
  basePriceCents: number,
  finalPriceCents: number,
  isCompany: boolean,
  currency: string,
  p: TaxProfile,
): string {
  const ordinary = serviceLineAmountCents(basePriceCents, isCompany, p);
  const charged = serviceLineAmountCents(finalPriceCents, isCompany, p);
  return `Rabattkod ${couponCode}: −${formatAmount(ordinary - charged, currency)} (ordinarie ${formatAmount(ordinary, currency)})`;
}

export interface ServiceSessionInput {
  serviceId: string;
  serviceTitle: string;
  serviceSlug: string;
  currency: string; // lower case, as Stripe wants
  userId: string;
  userEmail: string | undefined;
  isCompany: boolean;
  basePriceCents: number;
  finalPriceCents: number;
  couponCode: string | null;
  siteUrl: string;
  taxProfile: TaxProfile;
  /** The buyer's language: return addresses and Stripe's own language. Omitted ⇒ Swedish. */
  lang?: SiteLang;
  /** The language of the pages the buyer returns to, any installed one; left out ⇒ `lang`. */
  pageLang?: string;
}

/**
 * The parameters for `stripe.checkout.sessions.create` for a service purchase. Broken out so the tests can
 * ensure that the discount is only applied once: the line amount is already discounted and the session must never get
 * `discounts` or `allow_promotion_codes`.
 */
export function buildServiceSessionParams(i: ServiceSessionInput) {
  const { automaticTax, taxBehavior } = stripeCheckoutTax(i.taxProfile);
  const description = i.couponCode
    ? serviceCouponDescription(i.couponCode, i.basePriceCents, i.finalPriceCents, i.isCompany, i.currency, i.taxProfile)
    : undefined;

  return {
    mode: 'payment' as const,
    customer_email: i.userEmail,
    automatic_tax: { enabled: automaticTax },
    line_items: [{
      price_data: {
        currency: i.currency,
        product_data: { name: i.serviceTitle, ...(description ? { description } : {}) },
        unit_amount: serviceLineAmountCents(i.finalPriceCents, i.isCompany, i.taxProfile),
        ...(taxBehavior ? { tax_behavior: taxBehavior } : {}),
      },
      quantity: 1,
    }],
    metadata: {
      user_id: i.userId,
      service_id: i.serviceId,
      purchase_type: 'service',
      customer_type: i.isCompany ? 'company' : 'private',
      ...(i.couponCode ? { coupon_code: i.couponCode } : {}),
    },
    success_url: siteUrlFor(i.siteUrl, 'services', i.pageLang ?? i.lang ?? 'sv', i.serviceSlug) + '?payment=success',
    cancel_url: siteUrlFor(i.siteUrl, 'services', i.pageLang ?? i.lang ?? 'sv', i.serviceSlug) + '?payment=cancelled',
    locale: i.lang ?? 'sv',
  };
}
