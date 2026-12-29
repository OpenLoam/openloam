/**
 * send-participant-email: admin or the course's instructor emails selected participants in a course.
 *
 * - Authorization: requireCourseOwnerOrAdmin for the course in the call (Deps.authorize).
 * - Recipients: only enrollments in exactly that course with an active status (ACTIVE_ENROLLMENT_STATUSES);
 *   user ids outside the course or with another status are silently ignored (counted as `skipped`).
 * - Consent: the category `kursaktiviteter` via filterByCategory, so whoever has unsubscribed
 *   from course activities gets no mail.
 * - The text is plain text from the form. It is escaped and becomes paragraphs; no HTML from the caller.
 * - Instructors have a daily limit counted in recipients (sent_emails.sent_by in the last 24 hours).
 *   Replies to the mail go to the instructor's own address (Reply-To). Admin has no limit.
 *
 * All I/O is injected (`Deps`) so that the logic can be tested without a network.
 */
import type { AuthzResult } from '../_shared/authz.ts';
import type { SiteConfig } from '../_shared/config.ts';
import { countBatch, type MailMessage, type MailResult } from '../_shared/mail.ts';
import { notConfiguredBody } from '../_shared/integration.ts';
import { escapeHtml } from '../_shared/escapeHtml.ts';
import { emailLang } from '../_shared/emailI18n.ts';
import { buildFooter, unsubscribeUrl } from '../_shared/emailFooter.ts';

export const MAX_RECIPIENTS = 500;
export const INSTRUCTOR_DAILY_RECIPIENTS = 200;
export const MAX_SUBJECT = 200;
export const MAX_TEXT = 20000;
export const CATEGORY = 'kursaktiviteter';
const BATCH_SIZE = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Recipient { user_id: string; email: string; unsubscribe_token: string | null }
export interface CourseRow { title: string; language: string | null }

export interface Deps {
  authorize(courseId: string): Promise<AuthzResult>;
  course(courseId: string): Promise<CourseRow | null>;
  /** Active enrollments in the course among the given users, with the profile's email. */
  activeRecipients(courseId: string, userIds: string[]): Promise<Recipient[]>;
  /** Filters out those who have unsubscribed from the category (filterByCategory). */
  filterConsent(recipients: Recipient[]): Promise<Recipient[]>;
  /** Number of recipients the caller has emailed in the last 24 hours. */
  recipientsLast24h(userId: string): Promise<number>;
  /** The caller's own email (for Reply-To when an instructor sends). */
  callerEmail(userId: string): Promise<string | null>;
  siteConfig(): Promise<SiteConfig>;
  mailConfigured(): boolean;
  sendBatch(messages: MailMessage[]): Promise<MailResult>;
  logSent(entry: { subject: string; html: string; courseId: string; sentBy: string; succeeded: number; failed: number }): Promise<void>;
}

export interface HandlerResult { status: number; body: unknown }

/** Plain text ⇒ HTML: escaped, empty line = new paragraph, line break = <br>. */
export function textToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px 0;line-height:1.6">${escapeHtml(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

export async function handleSendParticipantEmail(body: unknown, deps: Deps): Promise<HandlerResult> {
  const b = (body ?? {}) as { courseId?: unknown; userIds?: unknown; subject?: unknown; text?: unknown };
  const courseId = b.courseId;
  const subject = typeof b.subject === 'string' ? b.subject.trim() : '';
  const text = typeof b.text === 'string' ? b.text.trim() : '';

  if (typeof courseId !== 'string' || !UUID_RE.test(courseId)) return { status: 400, body: { error: 'bad_request' } };
  if (!Array.isArray(b.userIds) || b.userIds.length === 0) return { status: 400, body: { error: 'bad_request' } };
  if (b.userIds.some((id) => typeof id !== 'string' || !UUID_RE.test(id))) return { status: 400, body: { error: 'bad_request' } };
  const userIds = [...new Set(b.userIds as string[])];
  if (userIds.length > MAX_RECIPIENTS) return { status: 400, body: { error: 'too_many', max: MAX_RECIPIENTS } };
  if (!subject || subject.length > MAX_SUBJECT || /[\r\n]/.test(subject)) return { status: 400, body: { error: 'invalid_subject' } };
  if (!text || text.length > MAX_TEXT) return { status: 400, body: { error: 'invalid_text' } };

  const auth = await deps.authorize(courseId);
  if (!auth.ok) {
    return auth.reason === 'forbidden'
      ? { status: 403, body: { error: 'forbidden' } }
      : { status: 401, body: { error: 'unauthorized' } };
  }

  if (!deps.mailConfigured()) return { status: 503, body: notConfiguredBody('mail') };

  const course = await deps.course(courseId);
  if (!course) return { status: 404, body: { error: 'course_not_found' } };

  let cfg: SiteConfig;
  try {
    cfg = await deps.siteConfig();
  } catch {
    return { status: 503, body: { error: 'site_url_missing' } };
  }

  const active = await deps.activeRecipients(courseId, userIds);
  const recipients = await deps.filterConsent(active);
  const skippedInactive = userIds.length - active.length;
  const skippedOptOut = active.length - recipients.length;

  if (!auth.isAdmin) {
    const used = await deps.recipientsLast24h(auth.userId);
    if (used + recipients.length > INSTRUCTOR_DAILY_RECIPIENTS) {
      return { status: 429, body: { error: 'daily_limit', remaining: Math.max(0, INSTRUCTOR_DAILY_RECIPIENTS - used) } };
    }
  }

  if (recipients.length === 0) {
    return { status: 200, body: { sent: 0, failed: 0, skippedInactive, skippedOptOut } };
  }

  const lang = emailLang(course.language);
  const replyTo = auth.isAdmin ? null : await deps.callerEmail(auth.userId);
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;color:#111827">
  <p style="margin:0 0 16px 0;font-size:13px;color:#6b7280">${escapeHtml(course.title)}</p>
  ${textToHtml(text)}
</div>`;

  let succeeded = 0;
  let failed = 0;
  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE);
    const messages: MailMessage[] = batch.map((r) => {
      const token = r.unsubscribe_token ?? '';
      const msg: MailMessage = {
        from: cfg.from,
        to: r.email,
        subject,
        html: html + buildFooter(token, CATEGORY, cfg.senderName, cfg.siteUrl, cfg.siteDomain, cfg.contactEmail, lang),
      };
      if (token) {
        msg.headers = {
          'List-Unsubscribe': `<${unsubscribeUrl(cfg.siteUrl, token, CATEGORY)}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        };
      }
      if (replyTo) msg.replyTo = replyTo;
      return msg;
    });
    try {
      const counted = countBatch(await deps.sendBatch(messages), batch.length);
      succeeded += counted.succeeded;
      failed += counted.failed;
    } catch (e) {
      console.error('[send-participant-email] batch failed:', e);
      failed += batch.length;
    }
  }

  try {
    await deps.logSent({ subject, html, courseId, sentBy: auth.userId, succeeded, failed });
  } catch (e) {
    console.warn('[send-participant-email] could not save to sent_emails:', e);
  }

  return { status: 200, body: { sent: succeeded, failed, skippedInactive, skippedOptOut } };
}
