/**
 * create-instructor-statement: the instructor sums up their fees and pays by invoice or by card.
 * The logic and the tests are in handler.ts. `verify_jwt = false` in config.toml; the caller is verified
 * with requireUser and the statement is limited to the caller's id. Stripe calls go through _shared/stripeOps.ts
 * (same account as other purchases); the payment is received by stripe-webhook (instructorStatement.ts).
 */
import { readNotifySettings } from '../_shared/notifySettings.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireUser } from '../_shared/authz.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { adminMailLang, EMAIL_TEXT, fill } from '../_shared/emailI18n.ts';
import { sendMail } from '../_shared/mail.ts';
import { getTaxProfile } from '../_shared/taxProfile.ts';
import { connectionLoader, isKeyRejectedByStripe, isMissingInStripe, platformErrorResponse, resolveCheckoutOps, resolveSessionOps, type StripeOps } from '../_shared/stripeOps.ts';
import { recordStatementPayment, type StatementDb } from '../stripe-webhook/instructorStatement.ts';
import { handleCreateInstructorStatement, type Deps } from './handler.ts';
import { sessionState, type CardStatement } from './openPayment.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

const CARD_COLUMNS = 'id, status, stripe_session_id, stripe_account_id, checkout_expires_at, created_at';

interface CardRow {
  id: string; status: string; stripe_session_id: string | null; stripe_account_id: string | null;
  checkout_expires_at: string | null; created_at: string;
}

const toCardStatement = (r: CardRow): CardStatement => ({
  id: r.id, status: r.status, sessionId: r.stripe_session_id, accountId: r.stripe_account_id,
  expiresAt: r.checkout_expires_at, createdAt: r.created_at,
});

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  try {
    const service = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');

    // Ops are created only when needed (card flow only) and reused within the request.
    let opsPromise: Promise<StripeOps | Response> | null = null;
    const ops = () => (opsPromise ??= resolveCheckoutOps(corsHeaders, { loadConnection: connectionLoader(service) }));
    const responseBody = async (r: Response) => ({ status: r.status, body: await r.json().catch(() => ({ error: 'stripe_unavailable' })) });

    const deps: Deps = {
      authorize: () => requireUser(req),
      taxProfile: () => getTaxProfile(service),
      now: () => Date.now(),
      async createStatement({ instructorId, method, taxRate, taxName, details }) {
        const { data, error } = await service.rpc('create_instructor_statement', {
          p_instructor: instructorId,
          p_method: method,
          p_tax_rate: taxRate,
          p_tax_name: taxName,
          p_company_name: details?.companyName ?? null,
          p_org_nr: details?.orgNr ?? null,
          p_address: details?.address ?? null,
          p_email: details?.email ?? null,
          p_reference: details?.reference || null,
        });
        if (error) {
          if (error.hint === 'nothing_to_bill') return null;
          if (error.hint === 'checkout_in_progress') return 'checkout_in_progress';
          throw error;
        }
        const row = Array.isArray(data) ? data[0] : data;
        return {
          statementId: row.statement_id,
          feeCount: row.fee_count,
          currency: row.currency,
          netCents: row.net_amount_cents,
          taxRate: Number(row.tax_rate),
          taxCents: row.tax_amount_cents,
        };
      },
      async saveProfile(userId, details) {
        const { error } = await service.from('profiles').update({
          company_name: details.companyName,
          company_org_nr: details.orgNr,
          invoice_address: details.address,
          invoice_email: details.email,
          invoice_reference: details.reference || null,
        }).eq('id', userId);
        if (error) throw error;
      },
      async notifyAdmin({ subject, html }) {
        const to = (await readNotifySettings(service)).admin_email?.trim();
        if (!to) return;
        const cfg = await getSiteConfig();
        await sendMail({ from: `${EMAIL_TEXT[adminMailLang()].admin.sender} <${cfg.senderEmail}>`, to, subject, html });
      },
      async openCardStatements(instructorId) {
        const { data, error } = await service.from('instructor_statements')
          .select(CARD_COLUMNS)
          .eq('instructor_id', instructorId)
          .eq('status', 'open');
        if (error) throw error;
        return (data ?? []).map(toCardStatement);
      },
      async findCardStatement(instructorId, statementId) {
        const { data, error } = await service.from('instructor_statements')
          .select(CARD_COLUMNS)
          .eq('id', statementId)
          .eq('instructor_id', instructorId)
          .eq('payment_method', 'card')
          .maybeSingle();
        if (error) throw error;
        return data ? toCardStatement(data) : null;
      },
      async inspectSession(sessionId, accountId) {
        const o = await resolveSessionOps(corsHeaders, { loadConnection: connectionLoader(service) }, accountId);
        // platform_unavailable (503) passes; a missing key or a disconnected account does not.
        if (o instanceof Response) return { kind: (await responseBody(o)).body?.error === 'platform_unavailable' ? 'unavailable' : 'unreadable' };
        if (!o.getCheckoutSession) return { kind: 'unreadable' };
        try {
          return sessionState(await o.getCheckoutSession(sessionId));
        } catch (err) {
          if (isMissingInStripe(err)) return { kind: 'missing' };
          console.error('retrieve session:', err instanceof Error ? err.message : 'error');
          return { kind: isKeyRejectedByStripe(err) ? 'rejected' : 'unavailable' };
        }
      },
      async expireSession(sessionId, accountId) {
        const o = await resolveSessionOps(corsHeaders, { loadConnection: connectionLoader(service) }, accountId);
        if (o instanceof Response) throw new Error('stripe saknas');
        await o.expireCheckoutSession(sessionId);
      },
      async releaseStatement(statementId, sessionId = null) {
        const { data, error } = await service.rpc('release_instructor_statement', { p_statement: statementId, p_session: sessionId });
        if (error) throw error;
        return data === true;
      },
      async completePayment(statementId, session) {
        const { data, error } = await recordStatementPayment(service as unknown as StatementDb, statementId, session);
        if (error) throw error;
        return String(data);
      },
      async startCheckout({ statement, email, expiresAtSec }) {
        const o = await ops();
        if (o instanceof Response) return { ok: false, ...(await responseBody(o)) };
        const cfg = await getSiteConfig();
        const base = cfg.siteUrl.replace(/\/+$/, '');
        try {
          const session = await o.createCheckoutSession({
            mode: 'payment',
            payment_method_types: ['card'],
            ...(email ? { customer_email: email } : {}),
            expires_at: expiresAtSec,
            line_items: [{
              price_data: {
                currency: statement.currency.toLowerCase(),
                product_data: { name: fill(EMAIL_TEXT[cfg.defaultLanguage].discord.statementFees, { count: statement.feeCount }) },
                unit_amount: statement.netCents + statement.taxCents,
              },
              quantity: 1,
            }],
            metadata: { kind: 'instructor_statement', statement_id: statement.statementId },
            payment_intent_data: { metadata: { kind: 'instructor_statement', statement_id: statement.statementId } },
            success_url: `${base}/admin?tab=avgifter&fees=paid`,
            cancel_url: `${base}/admin?tab=avgifter&fees=cancelled`,
            locale: 'auto',
          }, `instructor_statement:${statement.statementId}`);
          if (!session.url) throw new Error('Stripe gav ingen url');
          return { ok: true, sessionId: session.id, url: session.url, accountId: o.accountId };
        } catch (err) {
          const res = platformErrorResponse(err, corsHeaders);
          if (res) return { ok: false, ...(await responseBody(res)) };
          throw err;
        }
      },
      async attachCheckout(statementId, sessionId, expiresAtIso, accountId) {
        const { error } = await service.rpc('attach_instructor_statement_checkout', {
          p_statement: statementId, p_session: sessionId, p_expires_at: expiresAtIso, p_account: accountId,
        });
        if (error) throw error;
      },
    };

    const body = await req.json().catch(() => ({}));
    const result = await handleCreateInstructorStatement(body, deps);
    return json(result.body, result.status);
  } catch (err) {
    console.error('create-instructor-statement error:', err);
    return json({ error: 'internal_error' }, 500);
  }
});
