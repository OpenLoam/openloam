// admin-notify – sends admin mail and/or Discord notifications for internal events.
//
// Two kinds of callers:
//  * The browser (anon key or user session) may only choose one of PUBLIC_TYPES and send
//    an id. The function looks up what to show itself and requires that the event exists, is
//    fresh (FRESH_MINUTES) and belongs to the caller. Free content from the call is never used.
//      new_user    { user_id }                    newly registered account (auth.users.created_at)
//      new_review  { course_id } | { service_id }  the caller's submitted review (status pending)
//      new_booking { service_id }                 the caller's latest registration of interest
//  * Other edge functions send SERVICE_TYPES with the service role key as bearer and a
//    payload that is used as is (but escaped in the mail).
//
// Rate limit: per caller (user or IP) and once per event, in memory per instance
// (see RateLimiter). Service role is not covered.
//
// Network calls go with `fetch` directly against Supabase REST/Auth (easy to mock in the tests).
import { mergeNotifySettings, PRIVATE_NOTIFY_KEYS, type NotifySettingRow } from '../_shared/notifySettings.ts';
import { adminMailLang, EMAIL_TEXT } from '../_shared/emailI18n.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { sendMail } from '../_shared/mail.ts';
import { sendDiscordChannelEmbed, buildAdminDiscordEmbed } from '../_shared/discord.ts';
import {
  buildNotification,
  cleanServicePayload,
  DISCORD_SETTING_KEY,
  EMAIL_SETTING_KEY,
  FRESH_MINUTES,
  isFresh,
  isPublicType,
  isServiceType,
  isUuid,
  type NotifyType,
  type PublicType,
  RateLimiter,
  timingSafeEqual,
} from './notifications.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const ALL_SETTING_KEYS = [
  ...Object.values(EMAIL_SETTING_KEY),
  ...Object.values(DISCORD_SETTING_KEY),
  ...PRIVATE_NOTIFY_KEYS, // only there before migration 20261228120000
];

interface Env { url: string; anonKey: string; serviceKey: string }

function readEnv(): Env {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anonKey || !serviceKey) throw new Error('admin-notify: SUPABASE_URL/SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY saknas');
  return { url, anonKey, serviceKey };
}

/** GET against PostgREST with service role. Error ⇒ null (treated as "does not exist"). */
async function restRows(env: Env, path: string): Promise<Record<string, unknown>[] | null> {
  try {
    const res = await fetch(`${env.url}/rest/v1/${path}`, {
      headers: { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

/** The logged-in user's id from the bearer token, or null (anon key, invalid or expired). */
async function sessionUserId(env: Env, authHeader: string): Promise<string | null> {
  if (!authHeader.startsWith('Bearer ')) return null;
  try {
    const res = await fetch(`${env.url}/auth/v1/user`, {
      headers: { apikey: env.anonKey, Authorization: authHeader },
    });
    if (!res.ok) return null;
    const user = await res.json();
    return isUuid(user?.id) ? user.id : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const eq = (v: string) => `eq.${encodeURIComponent(v)}`;

type Resolved =
  | { kind: 'unauthorized' }
  | { kind: 'rate_limited' }
  | { kind: 'skip' }
  | { kind: 'ok'; payload: Record<string, string>; eventKey: string };

export interface HandlerOptions {
  now?: () => number;
  /** Calls per caller (user or IP). Default 10 per 10 minutes. */
  callerLimiter?: RateLimiter;
  /** The same event is notified at most once per FRESH_MINUTES. */
  eventLimiter?: RateLimiter;
}

export function createAdminNotifyHandler(opts: HandlerOptions = {}) {
  const now = opts.now ?? (() => Date.now());
  const callerLimiter = opts.callerLimiter ?? new RateLimiter(10, 10 * 60_000);
  const eventLimiter = opts.eventLimiter ?? new RateLimiter(1, FRESH_MINUTES * 60_000);

  async function resolvePublic(
    env: Env,
    req: Request,
    type: PublicType,
    raw: Record<string, unknown>,
    trusted: boolean,
  ): Promise<Resolved> {
    const t = now();
    const since = new Date(t - FRESH_MINUTES * 60_000).toISOString();
    const authHeader = req.headers.get('Authorization') ?? '';

    if (type === 'new_user') {
      // Registration often gives no session (email confirmation), so the anon key is enough.
      // The limit is that the account must be newly created; the content comes from auth.users.
      if (!trusted) {
        const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
        if (!callerLimiter.take(`ip:${ip}`, t)) return { kind: 'rate_limited' };
      }
      const userId = raw.user_id;
      if (!isUuid(userId)) return { kind: 'skip' };
      let user: Record<string, unknown> | null = null;
      try {
        const res = await fetch(`${env.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
          headers: { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}` },
        });
        if (res.ok) user = await res.json();
      } catch {
        user = null;
      }
      if (!user || user.id !== userId || !isFresh(user.created_at, t)) return { kind: 'skip' };
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      return {
        kind: 'ok',
        eventKey: `new_user:${userId}`,
        payload: { user_id: userId, name: str(meta.name).slice(0, 200), email: str(user.email) },
      };
    }

    // Review and registration of interest: only the logged-in user's own, fresh rows.
    const userId = await sessionUserId(env, authHeader);
    if (!userId) return { kind: 'unauthorized' };
    if (!trusted && !callerLimiter.take(`user:${userId}`, t)) return { kind: 'rate_limited' };

    if (type === 'new_review') {
      const courseId = raw.course_id;
      const serviceId = raw.service_id;
      const target = isUuid(courseId) && serviceId == null
        ? { col: 'course_id', id: courseId, table: 'courses', kind: 'course' }
        : isUuid(serviceId) && courseId == null
          ? { col: 'service_id', id: serviceId, table: 'services', kind: 'service' }
          : null;
      if (!target) return { kind: 'skip' };
      const reviews = await restRows(
        env,
        `reviews?user_id=${eq(userId)}&${target.col}=${eq(target.id)}&status=eq.pending` +
          `&submitted_at=gte.${encodeURIComponent(since)}&select=display_name,rating,review_text,submitted_at` +
          `&order=submitted_at.desc&limit=1`,
      );
      const review = reviews?.[0];
      if (!review || !isFresh(review.submitted_at, t)) return { kind: 'skip' };
      const products = await restRows(env, `${target.table}?id=${eq(target.id)}&select=title&limit=1`);
      return {
        kind: 'ok',
        eventKey: `new_review:${userId}:${target.id}`,
        payload: {
          user_id: userId,
          course_id: target.id,
          course_name: str(products?.[0]?.title) || target.id,
          product_kind: target.kind,
          display_name: str(review.display_name),
          rating: str(review.rating),
          review_text: str(review.review_text),
        },
      };
    }

    // new_booking
    const serviceId = raw.service_id;
    if (!isUuid(serviceId)) return { kind: 'skip' };
    const bookings = await restRows(
      env,
      `service_bookings?user_id=${eq(userId)}&service_id=${eq(serviceId)}` +
        `&created_at=gte.${encodeURIComponent(since)}&select=id,name,email,message,created_at` +
        `&order=created_at.desc&limit=1`,
    );
    const booking = bookings?.[0];
    if (!booking || !isFresh(booking.created_at, t)) return { kind: 'skip' };
    const services = await restRows(env, `services?id=${eq(serviceId)}&select=title&limit=1`);
    return {
      kind: 'ok',
      eventKey: `new_booking:${str(booking.id)}`,
      payload: {
        user_id: userId,
        service_name: str(services?.[0]?.title) || EMAIL_TEXT[adminMailLang()].admin.serviceLower,
        name: str(booking.name),
        email: str(booking.email),
        message: str(booking.message),
      },
    };
  }

  return async function handleAdminNotify(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    try {
      const env = readEnv();

      let body: Record<string, unknown>;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid_json' }, 400);
      }
      if (!body || typeof body !== 'object') return json({ error: 'invalid_json' }, 400);

      const type = body.type;
      const raw = (body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload))
        ? body.payload as Record<string, unknown>
        : {};
      const authHeader = req.headers.get('Authorization') ?? '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
      const trusted = bearer !== '' && timingSafeEqual(bearer, env.serviceKey);

      let payload: Record<string, string>;
      if (isServiceType(type)) {
        if (!trusted) return json({ error: 'service_role_required' }, 403);
        payload = cleanServicePayload(raw);
      } else if (isPublicType(type)) {
        const r = await resolvePublic(env, req, type, raw, trusted);
        if (r.kind === 'unauthorized') return json({ error: 'Unauthorized' }, 401);
        if (r.kind === 'rate_limited') return json({ error: 'rate_limited' }, 429);
        // The same response regardless of why: does not reveal whether an id exists.
        if (r.kind === 'skip') return json({ ok: true, skipped: 'no_matching_event' });
        if (!trusted && !eventLimiter.take(r.eventKey, now())) return json({ ok: true, skipped: 'duplicate' });
        payload = r.payload;
      } else {
        return json({ error: 'unknown_type' }, 400);
      }

      return await deliver(env, type as NotifyType, payload);
    } catch (err) {
      console.error('admin-notify error:', err);
      return json({ error: 'internal_error' }, 500);
    }
  };
}

async function deliver(env: Env, type: NotifyType, payload: Record<string, string>): Promise<Response> {
  const keys = ALL_SETTING_KEYS.map((k) => `"${k}"`).join(',');
  const [open, secret] = await Promise.all([
    restRows(env, `admin_settings?key=in.(${encodeURIComponent(keys)})&select=key,value`),
    restRows(env, 'admin_private_settings?select=key,value'),
  ]);
  const settings = mergeNotifySettings(open as NotifySettingRow[] | null, secret as NotifySettingRow[] | null);

  const adminEmail       = settings['admin_email']?.trim();
  const emailEnabled     = !!adminEmail && settings[EMAIL_SETTING_KEY[type]] !== 'false';
  const discordChannelId = settings['discord_admin_channel_id']?.trim();
  const discordEnabled   = !!discordChannelId && settings[DISCORD_SETTING_KEY[type]] === 'true';

  if (!emailEnabled && !discordEnabled) {
    return json({ ok: true, skipped: 'both channels disabled or not configured' });
  }

  // Name + discord_user_id are looked up server-side when user_id exists
  if (isUuid(payload.user_id)) {
    const profiles = await restRows(env, `profiles?id=${eq(payload.user_id)}&select=name,discord_user_id&limit=1`);
    const profile = profiles?.[0];
    if (profile?.name && !payload.user_name) payload.user_name = str(profile.name);
    if (profile?.discord_user_id) payload.discord_user_id = str(profile.discord_user_id);
  }

  let emailSent = false;
  let discordSent = false;

  if (emailEnabled) {
    try {
      const cfg = await getSiteConfig();
      const { subject, html } = buildNotification(type, payload, cfg.siteDomain);
      const res = await sendMail({
        from: EMAIL_TEXT[adminMailLang()].admin.sender + ' <' + cfg.senderEmail + '>',
        to: adminEmail!,
        subject,
        html,
      });
      if (res.ok) emailSent = true;
      else console.error('admin-notify email error:', res.bodyText);
    } catch (e) {
      // The mail is a side effect: Discord should still be able to go out.
      console.error('admin-notify email error:', e);
    }
  }

  if (discordEnabled) {
    const embed = buildAdminDiscordEmbed(type, payload);
    discordSent = await sendDiscordChannelEmbed(discordChannelId!, embed);
  }

  return json({ ok: true, emailSent, discordSent });
}

export const handleAdminNotify = createAdminNotifyHandler();
