import { supabase } from '@/integrations/supabase/client';

/**
 * Meeting and booking links: an event's address, a service's calendar, a course's coaching calendar.
 *
 * The database function `get_meeting_links` decides who gets which link (buyers, participants, the course's
 * instructor, admin; free services: everyone). A link the user may not have is simply missing from the answer.
 */
export type MeetingLinkKind = 'event' | 'service' | 'course';
export type MeetingLinks = { url: string | null; companyUrl: string | null };

/** The links the user may have, by id. Throws when they cannot be read: a form must never take that for "no link". */
export async function fetchMeetingLinks(kind: MeetingLinkKind, ids?: string[]): Promise<Map<string, MeetingLinks>> {
  if (ids && ids.length === 0) return new Map();
  const { data, error } = await supabase.rpc('get_meeting_links', { p_kind: kind, ...(ids ? { p_ids: ids } : {}) });
  if (error) throw error;
  return new Map((data ?? []).map((r) => [r.item_id, { url: r.url || null, companyUrl: r.company_url || null }]));
}

export async function fetchMeetingLink(kind: MeetingLinkKind, id: string): Promise<MeetingLinks | null> {
  return (await fetchMeetingLinks(kind, [id])).get(id) ?? null;
}

/**
 * The link right after a payment: the purchase is confirmed by Stripe's message to the server, usually
 * within seconds. Asks until it is there, or gives null after `timeoutMs`. Read errors count as "not yet".
 */
export async function waitForMeetingLink(
  kind: MeetingLinkKind,
  id: string,
  { timeoutMs, pollMs }: { timeoutMs: number; pollMs: number },
): Promise<MeetingLinks | null> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const found = await fetchMeetingLink(kind, id).catch(() => null);
    if (found || Date.now() + pollMs > until) return found;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}
