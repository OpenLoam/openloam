import { timingSafeEqual } from '../_shared/platformSignature.ts';

/**
 * retention-purge: scheduled by pg_cron (scripts/setup/cron.sql) with CRON_SECRET as bearer.
 * Calls the SQL function purge_expired_data(), which deletes leads and mail/reminder logs that are
 * older than admin_settings.retention allows, event sign-ups 12 months after the event and service bookings
 * 3 years after the booked time. Purchase records only when an admin has switched it on. The function returns the number of rows per table.
 */
export type PurgeDeps = {
  cronSecret: string;
  /** Calls the RPC purge_expired_data() with the service role and returns its JSON result. */
  purge: () => Promise<{ data: unknown; error: { message: string } | null }>;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

export async function handlePurge(req: Request, deps: PurgeDeps): Promise<Response> {
  const auth = req.headers.get('Authorization') ?? '';
  const provided = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!deps.cronSecret || !timingSafeEqual(provided, deps.cronSecret)) {
    return json({ error: 'Ej behörig.', code: 'unauthorized' }, 401);
  }

  const { data, error } = await deps.purge();
  if (error) {
    console.error('retention-purge failed:', error.message);
    return json({ error: 'purge_failed' }, 500);
  }
  console.log('retention-purge:', JSON.stringify(data));
  return json({ ok: true, result: data });
}
