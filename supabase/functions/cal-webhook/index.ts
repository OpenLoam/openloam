// Cal.com webhook: saves registrants for webinars (etc.) as campaign_leads.
//
// Configuration in Cal.com (per event type → Webhooks, or Settings → Developer → Webhooks):
//   Subscriber URL: https://<project>.supabase.co/functions/v1/cal-webhook?campaign=<campaign-slug>
//   Secret:         the same value as the edge function secret CAL_WEBHOOK_SECRET
//   Triggers:       Booking Created (+ optionally Booking Requested)
//
// Newsletter consent: add a checkbox as a booking question with identifier "newsletter".
// Without the box checked the lead is saved with subscribed_to_newsletter = false: it gets the campaign's
// practical info (purpose 'info'), but no marketing or newsletter.
// With the box checked the consent is only pending: a confirmation mail is sent and the consent
// applies only once the link has been clicked (double opt-in).
//
// Deployed with --no-verify-jwt (Cal.com sends no JWT) — authenticity is verified via the HMAC signature.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { notConfigured } from '../_shared/integration.ts';
import { saveAttendeeLead } from './lead.ts';

const SUPABASE_URL              = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CAL_WEBHOOK_SECRET        = Deno.env.get('CAL_WEBHOOK_SECRET') ?? '';

const HANDLED_TRIGGERS = new Set(['BOOKING_CREATED', 'BOOKING_REQUESTED']);

const emailRegex = /^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Checkbox (boolean), checkbox group (array) or string value from the Cal.com booking question.
function isChecked(value: unknown): boolean {
  if (value === true) return true;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return ['true', 'on', 'yes', 'ja', '1'].includes(value.trim().toLowerCase());
  return false;
}

type Attendee = { email?: string; name?: string; language?: { locale?: string } };

serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  if (!CAL_WEBHOOK_SECRET) {
    console.error('[cal-webhook] CAL_WEBHOOK_SECRET is missing');
    return notConfigured('cal');
  }

  const rawBody = await req.text();
  const signature = (req.headers.get('x-cal-signature-256') ?? '').trim().toLowerCase();
  const expected = await hmacHex(CAL_WEBHOOK_SECRET, rawBody);
  if (!signature || !timingSafeEqual(signature, expected)) {
    console.warn('[cal-webhook] wrong signature', signature ? '(header set)' : '(header missing)');
    return json({ error: 'Invalid signature' }, 401);
  }

  let event: { triggerEvent?: string; payload?: Record<string, unknown> };
  try {
    event = JSON.parse(rawBody);
  } catch {
    console.warn('[cal-webhook] invalid JSON');
    return json({ error: 'Invalid JSON' }, 400);
  }

  // Cal.com's "Ping test" and triggers we do not care about are just acknowledged.
  if (!event.triggerEvent || !HANDLED_TRIGGERS.has(event.triggerEvent)) {
    console.log('[cal-webhook] ignored trigger:', event.triggerEvent ?? 'missing');
    return json({ ignored: event.triggerEvent ?? 'unknown' });
  }

  const campaignSlug = new URL(req.url).searchParams.get('campaign')?.trim();
  if (!campaignSlug) {
    console.warn('[cal-webhook] campaign-parameter saknas i URL:en:', event.triggerEvent);
    return json({ error: 'campaign-parameter saknas i webhook-URL:en', code: 'missing_campaign' }, 400);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const { data: campaign } = await supabase
    .from('campaigns')
    .select('id')
    .eq('slug', campaignSlug)
    .maybeSingle();
  if (!campaign) {
    console.error('[cal-webhook] okänd kampanj:', campaignSlug);
    return json({ error: 'Kampanjen hittades inte', code: 'campaign_not_found' }, 404);
  }

  const payload = event.payload ?? {};
  const responses = (payload.responses ?? {}) as Record<string, { value?: unknown } | undefined>;
  const newsletter = isChecked(responses.newsletter?.value);

  // attendees contains the booker (and with seats the new seat); responses is a fallback.
  const attendees: Attendee[] = Array.isArray(payload.attendees) ? payload.attendees as Attendee[] : [];
  if (attendees.length === 0 && typeof responses.email?.value === 'string') {
    attendees.push({
      email: responses.email.value as string,
      name: typeof responses.name?.value === 'string' ? responses.name.value as string : undefined,
    });
  }

  if (attendees.length === 0) console.warn('[cal-webhook] no attendees in the payload, keys:', Object.keys(payload).join(','));

  let saved = 0;
  for (const attendee of attendees) {
    const email = attendee.email?.trim().toLowerCase();
    if (!email || !emailRegex.test(email)) {
      console.warn('[cal-webhook] skipping an attendee without a valid email');
      continue;
    }
    const name = attendee.name?.trim() || null;

    if (await saveAttendeeLead(supabase, campaign.id, { email, name, language: attendee.language?.locale }, newsletter)) saved++;
  }

  console.log('[cal-webhook]', event.triggerEvent, campaignSlug, 'sparade', saved);
  return json({ success: true, saved });
});
