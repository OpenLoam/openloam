import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { NO_PLATFORM, parseStripeConnection, type StripeConnectionState } from '@/lib/stripeConnection';

export const STRIPE_CONNECTION_QUERY_KEY = ['stripe-connection'] as const;

export type ConnectAction =
  | { action: 'status' }
  | { action: 'start'; mode: 'live' | 'test' }
  | { action: 'activate' }
  | { action: 'deactivate' }
  | { action: 'disconnect'; force?: boolean };

/** Flat type (the project runs without strictNullChecks): `code` is empty on `ok`, `data` empty on error. */
export type ConnectResult<T = Record<string, unknown>> = { ok: boolean; code: string; data: T };

/** The error code from the function's response body (`{ error }`), otherwise `unknown`. */
async function errorCode(error: unknown): Promise<string> {
  try {
    const ctx = (error as { context?: { json?: () => Promise<unknown> } }).context;
    const body = (await ctx?.json?.()) as { error?: unknown } | undefined;
    if (typeof body?.error === 'string') return body.error;
  } catch { /* the response body could not be read */ }
  return 'unknown';
}

/** Calls the edge function `stripe-connect` with the logged-in admin's JWT. */
export async function invokeStripeConnect<T = Record<string, unknown>>(body: ConnectAction): Promise<ConnectResult<T>> {
  const { data, error } = await supabase.functions.invoke('stripe-connect', { body });
  if (error) return { ok: false, code: await errorCode(error), data: {} as T };
  return { ok: true, code: '', data: (data ?? {}) as T };
}

/**
 * The connection's state. Only admin asks (the function requires admin); an error or missing platform
 * gives `platformConfigured: false`, so that no Stripe Connect UI is shown (plan 3.7).
 */
export function useStripeConnection(): { state: StripeConnectionState; isLoaded: boolean } {
  const { isAdmin } = useAuth();
  const { data, isSuccess } = useQuery({
    queryKey: STRIPE_CONNECTION_QUERY_KEY,
    enabled: isAdmin,
    staleTime: 30_000,
    retry: false,
    queryFn: async () => {
      const res = await invokeStripeConnect({ action: 'status' });
      return res.ok ? parseStripeConnection(res.data) : NO_PLATFORM;
    },
  });
  return { state: data ?? NO_PLATFORM, isLoaded: isSuccess };
}
