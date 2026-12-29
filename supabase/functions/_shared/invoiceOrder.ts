// Invoice order for company customers (services and courses). Pure functions (testable without a
// database) for validating invoice details and amounts. Corresponds to src/lib/invoiceOrder.ts in
// the frontend — keep the validation in sync.
import { adminMailLang, EMAIL_TEXT, emailLang, emailLocale, fill, type EmailLang } from './emailI18n.ts';
import { escapeHtml } from './escapeHtml.ts';
import { taxApplies, type TaxProfile } from './taxProfile.ts';

export type InvoiceDetails = {
  companyName: string;
  orgNr: string;
  address: string;
  email: string;
  reference: string; // optional, empty string when missing
};

export type InvoiceDetailsResult =
  | { ok: true; details: InvoiceDetails }
  | { ok: false; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Swedish organization number (556677-8899) or Swedish VAT number (SE556677889901).
const SE_ORG_RE = /^(\d{6}-?\d{4}|SE\d{10}01)$/i;
const OTHER_ORG_RE = /^[A-Za-z0-9][A-Za-z0-9 .\-/]{2,38}[A-Za-z0-9]$/;

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** Org number/VAT: strict for the seller country Sweden, otherwise a careful character check. */
export function isValidOrgNr(value: string, country: string): boolean {
  if (country.toUpperCase() === 'SE') return SE_ORG_RE.test(value.replace(/\s/g, ''));
  return OTHER_ORG_RE.test(value);
}

/** Validates and trims the invoice details. The error codes are stable strings that the frontend translates. */
export function validateInvoiceDetails(raw: unknown, taxProfile: TaxProfile): InvoiceDetailsResult {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const details: InvoiceDetails = {
    companyName: str(o.name),
    orgNr: str(o.orgNr),
    address: str(o.address),
    email: str(o.email),
    reference: str(o.reference),
  };
  if (details.companyName.length < 2 || details.companyName.length > 200) return { ok: false, error: 'invalid_company_name' };
  if (details.orgNr.length > 40 || !isValidOrgNr(details.orgNr, taxProfile.country)) return { ok: false, error: 'invalid_org_nr' };
  if (details.address.length < 5 || details.address.length > 500) return { ok: false, error: 'invalid_address' };
  if (details.email.length > 254 || !EMAIL_RE.test(details.email)) return { ok: false, error: 'invalid_email' };
  if (details.reference.length > 100) return { ok: false, error: 'invalid_reference' };
  return { ok: true, details };
}

export type InvoiceAmounts = { netCents: number; taxRate: number; taxCents: number; grossCents: number };

/**
 * Amounts for the invoice. The net is the company price excl. tax after coupon; tax is added with
 * the tax profile's rate (0 when the profile is not tax registered or the rate is 0).
 */
export function invoiceAmounts(netCents: number, p: TaxProfile): InvoiceAmounts {
  const taxRate = taxApplies(p) ? p.rate : 0;
  const taxCents = Math.round(netCents * taxRate / 100);
  return { netCents, taxRate, taxCents, grossCents: netCents + taxCents };
}

function money(cents: number, currency: string, locale: string): string {
  const major = (cents / 100).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${major} ${currency.toUpperCase()}`;
}

function row(label: string, value: string): string {
  return `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top">${escapeHtml(label)}</td><td>${value}</td></tr>`;
}

/** Line breaks in free text (address) become <br> after escaping. */
function multiline(v: string): string {
  return escapeHtml(v).replace(/\r?\n/g, '<br>');
}

export type InvoiceItemKind = 'service' | 'course';

export type InvoiceMailInput = {
  /** The service's or course's title. */
  itemTitle: string;
  /** What was ordered (default: service). */
  kind?: InvoiceItemKind;
  buyerEmail: string;
  details: InvoiceDetails;
  amounts: InvoiceAmounts;
  taxName: string;
  currency: string;
  couponCode: string | null;
  /** Link to the course (course purchases only): the buyer has access immediately, before the invoice is paid. */
  accessUrl?: string;
};

/** HTML to the admin when an invoice order has come in. All user text goes through escapeHtml. */
export function adminInvoiceMailHtml(i: InvoiceMailInput): string {
  const lang = adminMailLang();
  const t = EMAIL_TEXT[lang].admin;
  const m = (c: number) => money(c, i.currency, emailLocale(lang));
  const rows = [
    row(i.kind === 'course' ? t.course : t.service, escapeHtml(i.itemTitle)),
    row(t.buyer, escapeHtml(i.buyerEmail)),
    row(t.company, escapeHtml(i.details.companyName)),
    row(t.orgNr, escapeHtml(i.details.orgNr)),
    row(t.invoiceAddress, multiline(i.details.address)),
    row(t.invoiceEmail, escapeHtml(i.details.email)),
    row(t.reference, i.details.reference ? escapeHtml(i.details.reference) : '–'),
    row(t.net, escapeHtml(m(i.amounts.netCents))),
    row(i.taxName || t.tax, escapeHtml(`${i.amounts.taxRate} % = ${m(i.amounts.taxCents)}`)),
    row(t.toInvoice, `<strong>${escapeHtml(m(i.amounts.grossCents))}</strong>`),
    row(t.coupon, i.couponCode ? escapeHtml(i.couponCode) : '–'),
  ].join('\n');
  return `<h2 style="margin:0 0 16px">${fill(t.invoiceHeading, { kind: i.kind === 'course' ? t.courseLower : t.serviceLower })}</h2>
<table style="border-collapse:collapse">
${rows}
</table>
<p style="margin-top:16px">${t.invoiceBody}</p>`;
}

/** Subject line to the buyer (plain text, no escaping). */
export function buyerInvoiceMailSubject(lang: EmailLang, itemTitle: string): string {
  return fill(EMAIL_TEXT[lang].invoiceBuyer.subject, { title: itemTitle });
}

/** HTML confirmation to the buyer in the buyer's language. */
export function buyerInvoiceMailHtml(i: InvoiceMailInput & { siteName: string; lang?: EmailLang }): string {
  const lang = emailLang(i.lang);
  const x = EMAIL_TEXT[lang].invoiceBuyer;
  const m = (c: number) => money(c, i.currency, emailLocale(lang));
  return `<h2 style="margin:0 0 16px">${x.heading}</h2>
<p>${fill(x.intro, { title: escapeHtml(i.itemTitle), email: escapeHtml(i.details.email) })}</p>
<table style="border-collapse:collapse">
${row(x.company, escapeHtml(i.details.companyName))}
${row(x.orgNr, escapeHtml(i.details.orgNr))}
${row(x.net, escapeHtml(m(i.amounts.netCents)))}
${row(i.taxName || x.tax, escapeHtml(`${i.amounts.taxRate} % = ${m(i.amounts.taxCents)}`))}
${row(x.total, `<strong>${escapeHtml(m(i.amounts.grossCents))}</strong>`)}
</table>
${i.accessUrl ? `<p style="margin-top:16px">${x.access} <a href="${escapeHtml(i.accessUrl)}">${escapeHtml(i.accessUrl)}</a></p>` : ''}
<p style="margin-top:16px">${escapeHtml(i.siteName)}</p>`;
}
