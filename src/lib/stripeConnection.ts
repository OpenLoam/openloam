/**
 * Stripe Connect (stage 7): state and calls to the edge function `stripe-connect`.
 * The parser is crash-safe: anything that does not clearly
 * say `platformConfigured: true` counts as "no platform", so no Stripe Connect UI is shown.
 */
export type StripeConnectionState =
  | { platformConfigured: false }
  | {
      platformConfigured: true;
      status: 'disconnected' | 'connected';
      accountId: string | null;
      livemode: boolean | null;
      active: boolean;
      connectedAt: string | null;
      /** False when the platform's `ping` did not respond. */
      platformReachable: boolean;
      platformName: string | null;
      applicationFee: string | null;
      /** Unknown (null) when the platform does not state it. */
      chargesEnabled: boolean | null;
    };

export const NO_PLATFORM: StripeConnectionState = { platformConfigured: false };

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

export function parseStripeConnection(raw: unknown): StripeConnectionState {
  if (!raw || typeof raw !== 'object') return NO_PLATFORM;
  const r = raw as Record<string, unknown>;
  if (r.platformConfigured !== true) return NO_PLATFORM;
  const connected = r.status === 'connected';
  return {
    platformConfigured: true,
    status: connected ? 'connected' : 'disconnected',
    accountId: connected ? str(r.accountId) : null,
    livemode: connected && typeof r.livemode === 'boolean' ? r.livemode : null,
    active: connected && r.active === true,
    connectedAt: connected ? str(r.connectedAt) : null,
    platformReachable: r.platformReachable !== false,
    platformName: str(r.platformName),
    applicationFee: str(r.applicationFee),
    chargesEnabled: typeof r.chargesEnabled === 'boolean' ? r.chargesEnabled : null,
  };
}

/** The result after returning from the platform (`/admin?tab=betalningar&stripe=…`; before 2026-12-12 `tab=installningar`). */
export type StripeReturnResult = 'connected' | 'cancelled' | 'expired' | 'error';

export function parseStripeReturn(search: string): StripeReturnResult | null {
  const v = new URLSearchParams(search).get('stripe');
  return v === 'connected' || v === 'cancelled' || v === 'expired' || v === 'error' ? v : null;
}

/** True for an `https://` target without credentials (an extra check before redirecting). */
export function isSafeAuthorizeUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !!u.hostname;
  } catch {
    return false;
  }
}
