import { supabase } from '@/integrations/supabase/client';

/**
 * Deleting a course, a service or an event. The database refuses when there are purchases to keep, or a
 * checkout that is still open, and says which with a hint (trigger function keep_purchased_item,
 * migrations 20261226100000 and 20261227110000). What counts as a purchase is decided there and only there.
 */
export type DeletionBlock = 'has_purchases' | 'has_open_payment';

export type DeleteItemResult =
  | { status: 'deleted' }
  | { status: 'blocked'; reason: DeletionBlock }
  /** No row was deleted: already gone, or hidden by RLS (which gives no error). */
  | { status: 'not_deleted' }
  /** `message` is the database's own, or empty. */
  | { status: 'error'; message: string };

export async function deletePurchasableItem(table: 'courses' | 'services' | 'events', id: string): Promise<DeleteItemResult> {
  try {
    const { data, error } = await supabase.from(table).delete().eq('id', id).select('id');
    if (error) {
      if (error.hint === 'has_purchases' || error.hint === 'has_open_payment') return { status: 'blocked', reason: error.hint };
      return { status: 'error', message: error.message || error.code || '' };
    }
    return data?.length ? { status: 'deleted' } : { status: 'not_deleted' };
  } catch (e) {
    return { status: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}
