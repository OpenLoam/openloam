// Receiving events that the platform forwards (Stripe Connect stage 6).
// Contract: docs/stripe-platform-contract.md. All dependencies are passed in so that
// the logic can be tested without network, database or Stripe.
//
// Order (all errors give 4xx without details in the response, the cause is logged without content):
//  1 platform not configured ⇒ 503 integration_not_configured (unsigned is never let through)
//  2 X-Platform-Installation == installation id
//  3 HMAC signature over `${t}.${rawBody}` (both secrets, tolerance 300 s)
//  4 body = Stripe event; disconnected installation ⇒ 200 and ignore; otherwise
//    event.account == connected account and event.livemode == connected livemode
//  5 account.application.deauthorized ⇒ clear the connection locally
//  6 everything else ⇒ the event log (stripe_events, same as stripe-webhook) + handleStripeEvent
import type Stripe from 'npm:stripe@14';
import { notConfigured } from '../_shared/integration.ts';
import type { PlatformConfig } from '../_shared/platformClient.ts';
import {
  INSTALLATION_HEADER,
  SIGNATURE_HEADER,
  timingSafeEqual,
  verifyEventSignature,
  type VerifyOptions,
} from '../_shared/platformSignature.ts';
import { claimEvent, runLogged, type LogDb } from '../stripe-webhook/eventLog.ts';

export const DEAUTHORIZED_EVENT = 'account.application.deauthorized';

export interface ConnectionRow {
  status: 'disconnected' | 'connected';
  account_id: string | null;
  livemode: boolean | null;
  connected_at?: string | null;
}

export interface WebhookStore {
  getRow(): Promise<ConnectionRow | null>;
  /** Clears the connection (like disconnecting in stripe-connect). true = succeeded. */
  clearConnection(accountId: string): Promise<boolean>;
}

export interface WebhookDeps {
  platformConfig: PlatformConfig | null;
  store: WebhookStore;
  /** The same handler as stripe-webhook (`handleStripeEvent`, bound to the service client). */
  handleEvent: (event: Stripe.Event) => Promise<Response>;
  /** The event log (stripe_events). Without it the event is processed without a log. */
  logDb?: LogDb;
  verifyOptions?: VerifyOptions;
}

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const reject = (status: number, why: string) => {
  console.error('[stripe-connect-webhook] avvisad:', why);
  return json({ error: 'rejected' }, status);
};
const ok = (extra: Record<string, unknown> = {}) => json({ received: true, ...extra }, 200);

function parseEvent(raw: string): Stripe.Event | null {
  try {
    const e = JSON.parse(raw);
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || typeof e.type !== 'string') return null;
    if (typeof e.livemode !== 'boolean') return null;
    if (e.account != null && typeof e.account !== 'string') return null;
    return e as Stripe.Event;
  } catch {
    return null;
  }
}

export async function handleRequest(req: Request, deps: WebhookDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  // 1. Without a platform there is no secret to verify against.
  const cfg = deps.platformConfig;
  if (!cfg) return notConfigured('stripe_platform');

  // 2. Installation
  const installation = req.headers.get(INSTALLATION_HEADER) ?? '';
  if (!timingSafeEqual(installation, cfg.installationId)) return reject(401, 'fel installation');

  // 3. Signature over the exact raw bytes
  const rawBody = await req.text();
  const verified = await verifyEventSignature(cfg.secrets, rawBody, req.headers.get(SIGNATURE_HEADER), deps.verifyOptions);
  if (!verified.ok) return reject(401, `signatur: ${verified.reason}`);

  // 4. The event
  const event = parseEvent(rawBody);
  if (!event) return reject(400, 'ogiltig händelse');

  const row = await deps.store.getRow();
  if (!row || row.status !== 'connected' || !row.account_id || row.livemode === null) {
    // Acknowledge, otherwise the platform retries for days (3.5 step 4).
    console.warn('[stripe-connect-webhook] no connection, ignoring', event.id, event.type);
    return ok({ ignored: true });
  }
  if (event.account !== row.account_id) return reject(400, 'fel konto');
  if (event.livemode !== row.livemode) return reject(400, 'fel livemode');

  // 5. Disconnection from Stripe or the platform
  if (event.type === DEAUTHORIZED_EVENT) {
    // A resent event from before a new connection of the same account must not tear down the new connection.
    const connectedAt = row.connected_at ? Date.parse(row.connected_at) : NaN;
    if (typeof event.created === 'number' && !Number.isNaN(connectedAt) && event.created * 1000 < connectedAt) {
      console.warn('[stripe-connect-webhook] deauthorize is older than the connection, ignoring', event.id);
      return ok({ ignored: true });
    }
    if (!(await deps.store.clearConnection(row.account_id))) {
      console.error('[stripe-connect-webhook] could not clear the connection');
      return json({ error: 'internal' }, 500); // the platform retries
    }
    console.warn('[stripe-connect-webhook] kopplingen borttagen via deauthorize');
    return ok({ disconnected: true });
  }

  // 6. The same path as stripe-webhook: claim against double processing, then the handler.
  const handle = () => deps.handleEvent(event);
  if (!deps.logDb) return await handle();
  const claim = await claimEvent(deps.logDb, event);
  if (claim === 'duplicate') return ok();
  if (claim === 'inflight') return new Response('Event in progress', { status: 409 });
  return claim === 'claimed' ? await runLogged(deps.logDb, event, handle) : await handle();
}
