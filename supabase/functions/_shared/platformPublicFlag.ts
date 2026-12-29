// Public signal that the site is connected to the platform (Stripe Connect).
// The privacy template (/integritet) shows the platform as a sub-processor when the value is 'true'.
// admin_settings is publicly readable: only 'true'/'false', never an account id or anything else.
// Written by stripe-connect (connect/disconnect) and stripe-connect-webhook (deauthorize).

export const PLATFORM_CONNECTED_KEY = 'stripe_platform_connected';

/** The small part of the supabase client that is needed (can be mocked in tests). */
export interface FlagDb {
  from(table: 'admin_settings'): {
    upsert(row: { key: string; value: string; updated_at: string }, opts: { onConflict: string }): PromiseLike<{ error: unknown }>;
  };
}

/**
 * Sets the flag. Errors are logged but do not stop the connection: the local row in
 * `stripe_connection` is the truth, the flag only a public mirror of it.
 */
export async function writePlatformConnected(db: FlagDb, connected: boolean): Promise<boolean> {
  try {
    const { error } = await db
      .from('admin_settings')
      .upsert(
        { key: PLATFORM_CONNECTED_KEY, value: connected ? 'true' : 'false', updated_at: new Date().toISOString() },
        { onConflict: 'key' },
      );
    if (error) {
      console.error('[stripe-connect] could not save the public flag');
      return false;
    }
    return true;
  } catch {
    console.error('[stripe-connect] could not save the public flag');
    return false;
  }
}
