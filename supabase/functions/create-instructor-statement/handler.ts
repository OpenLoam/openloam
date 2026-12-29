/**
 * create-instructor-statement: an instructor sums up their fees and pays by invoice (part 1)
 * or by card through Stripe Checkout (part 2).
 *
 * - Authorization: logged-in user. The summary is scoped by the caller's id (the fees are their own);
 *   a user without fees gets `nothing_to_bill`.
 * - Only fees whose credit period has expired are included (the RPC create_instructor_statement decides that
 *   under a lock per instructor, so two simultaneous calls cannot invoice the same fee).
 * - The invoice details are validated as for invoice purchases (validateInvoiceDetails, the tax profile's country).
 * - The tax comes from the tax profile (rate 0 when no tax applies). Whether the fee is incl. or
 *   excl. tax is decided by instructor_billing.pricesIncludeTax in the database.
 * - Card (`method: 'card'`): the statement is created `open`, then the Stripe session, which is attached
 *   to it. stripe-webhook marks it paid (or releases it when the session expires). An open statement from an
 *   earlier request is settled with Stripe first (settleOpenStatement: ended and released, or recorded as
 *   paid), so a payment that Stripe reports as paid is recorded and not billed again. If that is not possible
 *   ⇒ 409 `checkout_in_progress` (503 `stripe_key_rejected` when Stripe does not accept the key).
 *   Limit: when the session can't be read (platform mode, or the key is missing), the RPC releases a payment
 *   an hour after its expiry unasked. If the webhook for a paid one was lost, its fees can then be billed again.
 *   If anything fails after the statement is created, it is released again. The payments module does
 *   not block this (decision).
 * - `{ action: 'resume' | 'cancel', statementId }` continues or cancels a card payment left halfway
 *   (openPayment.ts).
 * - Side effects (details saved on the profile, email to admin) never stop an invoice statement.
 *
 * All I/O is injected (`Deps`) so the logic can be tested without a network.
 */
import type { AuthzResult } from '../_shared/authz.ts';
import { adminMailLang, EMAIL_TEXT, emailLocale, fill } from '../_shared/emailI18n.ts';
import { escapeHtml } from '../_shared/escapeHtml.ts';
import { validateInvoiceDetails, type InvoiceDetails } from '../_shared/invoiceOrder.ts';
import { contentLang } from '../_shared/sitePaths.ts';
import { taxApplies, type TaxProfile } from '../_shared/taxProfile.ts';
import { minimumChargeCents } from '../_shared/stripeMinimum.ts';
import { handleOpenPayment, isLiveStatement, settleOpenStatement, type CardStatement, type OpenPaymentDeps } from './openPayment.ts';

export interface StatementResult {
  statementId: string;
  feeCount: number;
  currency: string;
  netCents: number;
  taxRate: number;
  taxCents: number;
}

export type PaymentMethod = 'invoice' | 'card';

export interface CreateStatementInput {
  instructorId: string;
  method: PaymentMethod;
  taxRate: number;
  taxName: string;
  /** Invoice only. */
  details: InvoiceDetails | null;
}

export type CheckoutStart =
  | { ok: true; sessionId: string; url: string; accountId: string | null }
  | { ok: false; status: number; body: unknown };

export interface Deps extends OpenPaymentDeps {
  authorize(): Promise<AuthzResult>;
  taxProfile(): Promise<TaxProfile>;
  /**
   * RPC create_instructor_statement. `null` = no fees to bill (hint nothing_to_bill),
   * `'checkout_in_progress'` = a card session is still live.
   */
  createStatement(input: CreateStatementInput): Promise<StatementResult | null | 'checkout_in_progress'>;
  saveProfile(userId: string, details: InvoiceDetails): Promise<void>;
  notifyAdmin(mail: { subject: string; html: string }): Promise<void>;
  /** The instructor's statements with status `open`. */
  openCardStatements(instructorId: string): Promise<CardStatement[]>;
  /** Creates the Stripe session. A ready error response (e.g. 503 when Stripe is missing) comes as `ok: false`. */
  startCheckout(input: { statement: StatementResult; email: string | null; expiresAtSec: number }): Promise<CheckoutStart>;
  /** RPC attach_instructor_statement_checkout. */
  attachCheckout(statementId: string, sessionId: string, expiresAtIso: string, accountId: string | null): Promise<void>;
}

export interface HandlerResult { status: number; body: unknown }

function money(cents: number, currency: string): string {
  const major = (cents / 100).toLocaleString(emailLocale(adminMailLang()), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${major} ${currency}`;
}

/** Mail to the admin. All user text goes through escapeHtml. */
export function adminStatementMailHtml(
  i: { instructorEmail: string; details: InvoiceDetails; statement: StatementResult; taxName: string },
): string {
  const t = EMAIL_TEXT[adminMailLang()].admin;
  const row = (label: string, value: string) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top">${escapeHtml(label)}</td><td>${value}</td></tr>`;
  const s = i.statement;
  const rows = [
    row(t.instructor, escapeHtml(i.instructorEmail)),
    row(t.enrollmentCount, String(s.feeCount)),
    row(t.company, escapeHtml(i.details.companyName)),
    row(t.orgNr, escapeHtml(i.details.orgNr)),
    row(t.invoiceAddress, escapeHtml(i.details.address).replace(/\r?\n/g, '<br>')),
    row(t.invoiceEmail, escapeHtml(i.details.email)),
    row(t.reference, i.details.reference ? escapeHtml(i.details.reference) : '–'),
    row(t.net, escapeHtml(money(s.netCents, s.currency))),
    row(i.taxName || t.tax, escapeHtml(`${s.taxRate} % = ${money(s.taxCents, s.currency)}`)),
    row(t.toInvoice, `<strong>${escapeHtml(money(s.netCents + s.taxCents, s.currency))}</strong>`),
  ].join('\n');
  return `<h2 style="margin:0 0 16px">${t.statementHeading}</h2>
<table style="border-collapse:collapse">
${rows}
</table>
<p style="margin-top:16px">${t.statementBody}</p>`;
}

/** Lifetime of the Stripe session (same as other purchases, `CHECKOUT_SESSION_MINUTES`). */
export const CARD_CHECKOUT_MINUTES = 31;

async function releaseQuietly(deps: Deps, statementId: string): Promise<void> {
  try {
    await deps.releaseStatement(statementId);
  } catch (e) {
    console.error('release statement (card):', e);
  }
}

/**
 * Settles the instructor's open card statements before a new one is created. A response ⇒ stop and answer that.
 * Invoice: only abandoned ones, a live card payment is left alone (the RPC answers checkout_in_progress).
 */
async function settleEarlier(userId: string, method: PaymentMethod, deps: Deps): Promise<HandlerResult | null> {
  const busy = { status: 409, body: { error: 'checkout_in_progress' } };
  for (const open of await deps.openCardStatements(userId)) {
    const live = isLiveStatement(open, deps.now());
    if (live && method === 'invoice') continue;
    const result = await settleOpenStatement('cancel', open, deps);
    if (!('error' in result)) {
      if (result.outcome === 'processing') return busy;
      continue;
    }
    // Abandoned, and Stripe can't be asked (platform mode, or the key is gone): the RPC releases it, as before.
    if (!live && result.error === 'payment_status_unknown') continue;
    console.error('earlier card payment not settled:', open.id, result.error);
    return result.error === 'stripe_key_rejected' ? { status: 503, body: { error: result.error } } : busy;
  }
  return null;
}

async function handleCard(userId: string, email: string | null, tax: TaxProfile, deps: Deps): Promise<HandlerResult> {
  const busy = { status: 409, body: { error: 'checkout_in_progress' } };

  const stop = await settleEarlier(userId, 'card', deps);
  if (stop) return stop;

  const taxRate = taxApplies(tax) ? tax.rate : 0;
  const created = await deps.createStatement({ instructorId: userId, method: 'card', taxRate, taxName: tax.name.sv, details: null });
  if (created === 'checkout_in_progress') return busy;
  if (!created) return { status: 409, body: { error: 'nothing_to_bill' } };

  const total = created.netCents + created.taxCents;
  if (total < minimumChargeCents(created.currency)) {
    await releaseQuietly(deps, created.statementId);
    return { status: 400, body: { error: 'amount_too_small' } };
  }

  const expiresAtSec = Math.floor(deps.now() / 1000) + CARD_CHECKOUT_MINUTES * 60;
  let started: CheckoutStart;
  try {
    started = await deps.startCheckout({ statement: created, email, expiresAtSec });
  } catch (e) {
    await releaseQuietly(deps, created.statementId);
    throw e;
  }
  if (!started.ok) {
    await releaseQuietly(deps, created.statementId);
    return { status: started.status, body: started.body };
  }

  try {
    await deps.attachCheckout(created.statementId, started.sessionId, new Date(expiresAtSec * 1000).toISOString(), started.accountId);
  } catch (e) {
    // Without the link the webhook cannot find the statement: the session must not stay payable.
    console.error('koppla session (kort):', e);
    try {
      await deps.expireSession(started.sessionId, started.accountId);
      await deps.releaseStatement(created.statementId);
    } catch (e2) {
      console.error(`cleanup after failed attach (card), session ${started.sessionId}:`, e2);
    }
    throw e;
  }

  return { status: 200, body: { ok: true, ...created, totalCents: total, url: started.url } };
}

export async function handleCreateInstructorStatement(body: unknown, deps: Deps): Promise<HandlerResult> {
  const auth = await deps.authorize();
  if (!auth.ok) return { status: 401, body: { error: 'unauthorized' } };

  const b = (body ?? {}) as { action?: unknown; statementId?: unknown; method?: unknown; company?: unknown };
  if (b.action === 'resume' || b.action === 'cancel') return handleOpenPayment(b.action, b.statementId, auth.userId, deps);
  if (b.method !== 'invoice' && b.method !== 'card') return { status: 400, body: { error: 'unsupported_method' } };

  const tax = await deps.taxProfile();
  if (b.method === 'card') return handleCard(auth.userId, auth.email ?? null, tax, deps);

  const parsed = validateInvoiceDetails(b.company, tax);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const details = parsed.details;

  const taxRate = taxApplies(tax) ? tax.rate : 0;
  const taxName = tax.name.sv;
  const stop = await settleEarlier(auth.userId, 'invoice', deps);
  if (stop) return stop;
  const statement = await deps.createStatement({ instructorId: auth.userId, method: 'invoice', taxRate, taxName, details });
  if (statement === 'checkout_in_progress') return { status: 409, body: { error: 'checkout_in_progress' } };
  if (!statement) return { status: 409, body: { error: 'nothing_to_bill' } };

  try {
    await deps.saveProfile(auth.userId, details);
  } catch (e) {
    console.error('profil-uppdatering (utbildaravgifter):', e);
  }
  try {
    await deps.notifyAdmin({
      subject: fill(EMAIL_TEXT[adminMailLang()].admin.statementSubject, { who: details.companyName }),
      html: adminStatementMailHtml({ instructorEmail: auth.email ?? '', details, statement, taxName: tax.name[contentLang(adminMailLang())] || taxName }),
    });
  } catch (e) {
    console.error('email (instructor fees):', e);
  }

  return { status: 200, body: { ok: true, ...statement, totalCents: statement.netCents + statement.taxCents } };
}
