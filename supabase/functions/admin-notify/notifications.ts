// Pure parts of admin-notify (no network calls): event types, mail templates and a simple
// rate limit. Tested in notifications.test.ts.
import { adminMailLang, EMAIL_TEXT, emailLocale, fill } from '../_shared/emailI18n.ts';
import { escapeHtml } from '../_shared/escapeHtml.ts';

/**
 * Events that the browser may send. The caller only chooses a type and an id; everything that is shown
 * is looked up on the server (handler.ts) and must be a fresh event that the caller made themselves.
 */
export const PUBLIC_TYPES = ['new_user', 'new_review', 'new_booking'] as const;

/** Events that only other edge functions send. Require the service role key as bearer. */
export const SERVICE_TYPES = ['new_enrollment', 'new_reflection', 'new_event_signup', 'new_discord_comment'] as const;

export type PublicType = typeof PUBLIC_TYPES[number];
export type ServiceType = typeof SERVICE_TYPES[number];
export type NotifyType = PublicType | ServiceType;

export function isPublicType(t: unknown): t is PublicType {
  return typeof t === 'string' && (PUBLIC_TYPES as readonly string[]).includes(t);
}
export function isServiceType(t: unknown): t is ServiceType {
  return typeof t === 'string' && (SERVICE_TYPES as readonly string[]).includes(t);
}

// Type-to-setting key (mail)
export const EMAIL_SETTING_KEY: Record<NotifyType, string> = {
  new_user:            'notify_new_users',
  new_enrollment:      'notify_new_enrollments',
  new_review:          'notify_new_reviews',
  new_reflection:      'reflection_email_notifications',
  new_booking:         'notify_new_bookings',
  new_event_signup:    'notify_new_event_signups',
  new_discord_comment: 'notify_new_discord_comments',
};

// Type-to-setting key (Discord)
export const DISCORD_SETTING_KEY: Record<NotifyType, string> = {
  new_user:            'discord_notify_new_users',
  new_enrollment:      'discord_notify_new_enrollments',
  new_review:          'discord_notify_new_reviews',
  new_reflection:      'discord_notify_new_reflections',
  new_booking:         'discord_notify_new_bookings',
  new_event_signup:    'discord_notify_new_event_signups',
  new_discord_comment: 'discord_notify_new_discord_comments',
};

/** How old an event (registration, submitted review, signup) may be at most. */
export const FRESH_MINUTES = 15;

export function isFresh(iso: unknown, now: number, minutes = FRESH_MINUTES): boolean {
  if (typeof iso !== 'string') return false;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return false;
  // A little margin forward for clock differences between the database and the function.
  return t <= now + 60_000 && now - t <= minutes * 60_000;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

const MAX_FIELD = 2000;

/**
 * Payload from a trusted caller (service role): only string fields (numbers are converted), the rest
 * is dropped, and the length is truncated. The values are escaped in the template anyway.
 */
export function cleanServicePayload(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v.slice(0, MAX_FIELD);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = String(v);
  }
  return out;
}

/** Compares two strings without the response time revealing how far they match. */
export function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/**
 * Simple in-memory rate limit (fixed-length window). Applies per instance of the function and
 * is reset when the instance restarts, so it is a protection against quick repetitions, not a
 * guarantee. The real limit is that every public event must exist and be fresh.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number) {}

  /** true = let through (and count the call), false = over the limit. */
  take(key: string, now: number): boolean {
    const since = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (list.length >= this.max) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 5000) this.prune(now);
    return true;
  }

  private prune(now: number) {
    const since = now - this.windowMs;
    for (const [k, list] of this.hits) {
      if (!list.some((t) => t > since)) this.hits.delete(k);
    }
  }
}

function formatAmount(cents: string | undefined, currency: string | undefined, fallback?: string): string {
  if (!cents || !currency) return fallback || '–';
  const n = parseInt(cents, 10);
  if (!Number.isFinite(n)) return fallback || '–';
  try {
    return new Intl.NumberFormat(emailLocale(adminMailLang()), { style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: 0 })
      .format(n / 100);
  } catch {
    return `${(n / 100).toFixed(0)} ${currency.toUpperCase()}`;
  }
}

/**
 * Mail to the admin. All text from the call or the database is escaped in the HTML part; the subject line is
 * plain text and is not escaped.
 */
export function buildNotification(
  type: NotifyType,
  p: Record<string, string>,
  siteDomain: string,
): { subject: string; html: string } {
  const e = escapeHtml;
  const t = EMAIL_TEXT[adminMailLang()].admin;
  const footer = `<hr style="margin-top:24px;border:none;border-top:1px solid #e5e7eb"/>
<p style="color:#9ca3af;font-size:12px;margin:8px 0 0">${fill(t.footer, { site: e(siteDomain) })}</p>`;

  // The value is escaped here; `rowHtml` takes finished (already escaped) HTML.
  const rowHtml = (label: string, html: string) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;white-space:nowrap">${e(label)}</td><td style="padding:4px 0">${html}</td></tr>`;
  const row = (label: string, value?: string) => (value ? rowHtml(label, e(value)) : '');

  switch (type) {
    case 'new_user':
      return {
        subject: fill(t.newUserSubject, { who: p.name || p.email }),
        html: `<h2 style="margin:0 0 16px">${t.newUserHeading}</h2>
<table style="border-collapse:collapse">
  ${row(t.name, p.name || '–')}
  ${row(t.email, p.email)}
</table>${footer}`,
      };

    case 'new_enrollment':
      return {
        subject: fill(t.purchaseSubject, { title: p.course_name ?? p.course_id, who: p.user_email }),
        html: `<h2 style="margin:0 0 16px">${t.purchaseHeading}</h2>
<table style="border-collapse:collapse">
  ${row(t.course, p.course_name ?? p.course_id)}
  ${row(t.buyer, p.user_email)}
  ${row(t.amount, formatAmount(p.amount_cents, p.currency, p.amount))}
  ${row(t.coupon, p.coupon_code)}
  ${row(t.purchaseType, p.purchase_type)}
</table>${footer}`,
      };

    case 'new_review': {
      const rating = parseInt(p.rating ?? '0', 10);
      const stars = rating >= 1 && rating <= 5 ? '⭐'.repeat(rating) : '–';
      const label = p.product_kind === 'service' ? t.service : t.course;
      return {
        subject: fill(t.reviewSubject, { title: p.course_name ?? p.course_id }),
        html: `<h2 style="margin:0 0 16px">${t.reviewHeading}</h2>
<table style="border-collapse:collapse">
  ${row(label, p.course_name ?? p.course_id)}
  ${row(t.by, p.display_name)}
  ${row(t.rating, stars)}
</table>
${p.review_text ? `<blockquote style="border-left:3px solid #e5e7eb;margin:16px 0;padding:8px 16px;color:#374151">${e(p.review_text)}</blockquote>` : ''}
${footer}`,
      };
    }

    case 'new_reflection': {
      const displayName = p.user_name || t.someParticipant;
      return {
        subject: fill(t.reflectionSubject, { title: p.lesson_title || t.lessonLower, who: displayName }),
        html: `<h2 style="margin:0 0 16px">${t.reflectionHeading}</h2>
<table style="border-collapse:collapse">
  ${row(t.lesson, p.lesson_title)}
  ${row(t.by, displayName)}
  ${row(t.visibility, t.sharedWithYou)}
</table>
${footer}`,
      };
    }

    case 'new_booking':
      return {
        subject: fill(t.bookingSubject, { title: p.service_name ?? t.serviceLower, who: p.name }),
        html: `<h2 style="margin:0 0 16px">${t.bookingHeading}</h2>
<table style="border-collapse:collapse">
  ${row(t.service, p.service_name)}
  ${row(t.name, p.name)}
  ${p.email ? rowHtml(t.email, `<a href="mailto:${e(encodeURIComponent(p.email).replace(/%40/g, '@'))}">${e(p.email)}</a>`) : ''}
  ${row(t.message, p.message || '–')}
</table>${footer}`,
      };

    case 'new_event_signup':
      return {
        subject: fill(t.eventSubject, { title: p.event_title ?? t.eventLower, date: p.event_date ?? '' }),
        html: `<h2 style="margin:0 0 16px">${t.eventHeading}</h2>
<table style="border-collapse:collapse">
  ${row(t.event, p.event_title)}
  ${row(t.date, p.event_date)}
  ${row(t.participant, p.user_name || p.user_email || '–')}
</table>${footer}`,
      };

    case 'new_discord_comment': {
      const url = /^https:\/\//i.test(p.channel_url ?? '') ? p.channel_url : '';
      return {
        subject: fill(t.discordSubject, { title: p.post_title ?? t.postLower }),
        html: `<h2 style="margin:0 0 16px">${t.discordHeading}</h2>
<table style="border-collapse:collapse">
  ${row(t.post, p.post_title)}
  ${row(t.commentsTotal, p.message_count)}
  ${url ? rowHtml(t.openChannel, `<a href="${e(url)}">${e(url)}</a>`) : ''}
</table>${footer}`,
      };
    }
  }
}
