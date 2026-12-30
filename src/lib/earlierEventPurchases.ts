import { supabase } from '@/integrations/supabase/client';

/**
 * A refunded event purchase whose date was bought again no longer has a sign-up of its own: there is one row per
 * person and date, and it follows the latest checkout. The database keeps the refunded ones in
 * `event_signups.earlier_purchases`, and this finds the event's name through it.
 */
type Payment = { purchase_type: string | null; stripe_session_id: string | null; item_title: string | null };

const lacksEventName = (p: Payment) => p.purchase_type === 'event' && !p.item_title && !!p.stripe_session_id;

/** Asks the database only when a name is missing. If it can't answer, the list is shown without the name. */
export async function withEarlierEventNames<T extends Payment>(payments: T[]): Promise<T[]> {
  if (!payments.some(lacksEventName)) return payments;
  // An error includes the column being missing, on a site where its migration has not run.
  const { data, error } = await supabase
    .from('event_signups')
    .select('event_date, earlier_purchases, events(title)')
    .not('earlier_purchases', 'is', null);
  if (error || !data) return payments;

  const names = new Map<string, string>();
  for (const row of data) {
    const event = row.events as { title?: string | null } | null;
    if (!event?.title || !Array.isArray(row.earlier_purchases)) continue;
    for (const purchase of row.earlier_purchases) {
      const session = (purchase as { stripe_session_id?: unknown } | null)?.stripe_session_id;
      // Same form as get_admin_payments() uses for the other event payments.
      if (typeof session === 'string') names.set(session, `${event.title} (${row.event_date})`);
    }
  }
  return payments.map((p) => (lacksEventName(p) ? { ...p, item_title: names.get(p.stripe_session_id!) ?? null } : p));
}
