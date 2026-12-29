// Whether the site may take payment. The ONLY place in edge functions that decides it —
// the checkout functions call `paymentsAllowed`, no other code reads the flag.
// Corresponds to `useModules().paymentsAllowed` in the frontend.
//
// Today: the `payments` module in admin_settings.modules (`v: 1`). A missing/broken
// setting ⇒ allowed (everything on by default, same as the parser in
// src/modules/settings.ts). Only an explicit `false` turns it off.
//
// Later (superadmin/license): allowed = the license gives `payments` AND
// the admin has not turned it off. Put the license check here, not in the functions.
//
// stripe-webhook and create-refund do NOT call this: ongoing purchases and
// refunds must complete even when the module is off.

// Loose type instead of the supabase-js type: it pulls in @types/node (missing when
// the Deno tests run in CI) and a strict structural type gives "Type instantiation is
// excessively deep" when the real client is passed in.
export type SettingsReader = { from: (table: string) => unknown };
type SettingsQuery = {
  select(cols: string): { eq(col: string, val: string): { maybeSingle(): PromiseLike<{
    data: { value?: string | null } | null; error: { message: string } | null;
  }> } };
};

/** Pure parsing of the admin_settings.modules value (testable without a database). */
export function paymentsEnabledFromModules(raw: string | null | undefined): boolean {
  if (!raw) return true;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || p.v !== 1) return true;
    const enabled = p.enabled && typeof p.enabled === 'object' ? p.enabled : {};
    return enabled.payments !== false;
  } catch {
    return true;
  }
}

/** Reads the setting with the service client. Read error ⇒ allowed (the default). */
export async function paymentsAllowed(supabase: SettingsReader): Promise<boolean> {
  const { data, error } = await (supabase.from('admin_settings') as SettingsQuery)
    .select('value')
    .eq('key', 'modules')
    .maybeSingle();
  if (error) {
    console.error('[payments] could not read admin_settings.modules:', error.message);
    return true;
  }
  return paymentsEnabledFromModules(data?.value ?? null);
}

export const PAYMENTS_DISABLED_ERROR = 'payments_disabled';

export function paymentsDisabled(corsHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: PAYMENTS_DISABLED_ERROR }), {
    status: 403,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
