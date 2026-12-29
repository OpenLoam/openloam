/**
 * enroll-participants: admin or the course's instructor adds participants to a cohort.
 *
 * Flow per address: existing account ⇒ enroll; otherwise the account is created with an invitation link
 * (generateLink, no mail from Supabase) and enrolled. Enrollment is done by the RPC
 * `enroll_participant` (seat check, never overwriting an active/removed/ongoing purchase).
 * The welcome mail (shared template) goes out for each new enrollment; new accounts get a button to
 * choose a password. A new account whose enrollment did not happen is removed again.
 *
 * Privacy: towards an instructor new and existing accounts are both reported as `added`, so that
 * the function does not reveal which addresses have an account on the site. Invitation links are never
 * logged (sent_emails gets a copy of the mail without the link).
 *
 * All I/O is injected (`Deps`) so that the logic can be tested without a network.
 */
import type { AuthzResult } from '../_shared/authz.ts';
import type { SiteConfig } from '../_shared/config.ts';
import type { MailMessage } from '../_shared/mail.ts';
import { buildWelcomeEmail } from '../_shared/welcomeEmail.ts';

export const MAX_PER_CALL = 100;
export const INSTRUCTOR_DAILY_LIMIT = 200;
const MAX_NAME = 120;
const MAX_EMAIL = 254;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

export type EnrollStatus =
  | 'added' | 'invited' | 'already_enrolled' | 'removed' | 'checkout_pending' | 'cohort_full'
  | 'invalid' | 'failed';

export interface EntryResult { email: string; status: EnrollStatus; mailFailed?: boolean }

export interface CohortRow { course_id: string; name: string | null; start_date: string | null; self_paced: boolean | null; drip_base?: string | null }
export interface CourseRow { title: string; slug: string; description: string | null; language: string | null }
export interface ProfileRow { id: string; name: string | null; unsubscribe_token: string | null }

export interface Deps {
  authorize(courseId: string): Promise<AuthzResult>;
  cohort(cohortId: string): Promise<CohortRow | null>;
  course(courseId: string): Promise<CourseRow | null>;
  /** Number of manual additions the caller has made in the last 24 hours. */
  manualAddsLast24h(userId: string): Promise<number>;
  findProfileByEmail(email: string): Promise<ProfileRow | null>;
  profile(userId: string): Promise<ProfileRow | null>;
  /** Creates the account and gives the invitation's token hash (sends no mail). */
  invite(email: string, name: string | null): Promise<{ userId: string; hashedToken: string } | null>;
  /** Does any module in the course have drip (available_after_days/available_from)? */
  courseHasDrip(courseId: string): Promise<boolean>;
  deleteUser(userId: string): Promise<void>;
  /** RPC enroll_participant; returns the outcome. */
  enroll(userId: string, cohortId: string, addedBy: string): Promise<string>;
  siteConfig(): Promise<SiteConfig>;
  sendMail(msg: MailMessage): Promise<{ ok: boolean }>;
  logSent(entry: { subject: string; html: string; courseId: string; succeeded: number; failed: number }): Promise<void>;
}

/**
 * The invitation link goes to the site's own /auth/confirm (verifyOtp with token_hash, the same way
 * as the mail templates in supabase/templates), not to Supabase's /verify. Then no entry is needed in
 * Auth → Redirect URLs, the page is open in locked mode, and a link preview in the mail client
 * does not consume the token. Then /nytt-losenord.
 */
export function inviteLink(siteUrl: string, hashedToken: string): string {
  return `${siteUrl}/auth/confirm?token_hash=${encodeURIComponent(hashedToken)}&type=invite&next=/nytt-losenord`;
}

export interface HandlerResult { status: number; body: unknown }

type RawEntry = { email?: unknown; name?: unknown };

/** Normalizes and validates the list. Duplicates (the same email) are merged, the first name applies. */
export function normalizeEntries(raw: unknown): { valid: { email: string; name: string | null }[]; invalid: string[] } {
  const valid: { email: string; name: string | null }[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(raw)) return { valid, invalid };
  for (const item of raw as RawEntry[]) {
    const email = typeof item?.email === 'string' ? item.email.trim().toLowerCase() : '';
    if (!email || email.length > MAX_EMAIL || !EMAIL_RE.test(email)) {
      invalid.push(typeof item?.email === 'string' ? item.email.slice(0, MAX_EMAIL) : '');
      continue;
    }
    if (seen.has(email)) continue;
    seen.add(email);
    const name = typeof item?.name === 'string' && item.name.trim() ? item.name.trim().slice(0, MAX_NAME) : null;
    valid.push({ email, name });
  }
  return { valid, invalid };
}

const RPC_STATUS: Record<string, EnrollStatus> = {
  enrolled: 'added',
  already_enrolled: 'already_enrolled',
  removed: 'removed',
  checkout_pending: 'checkout_pending',
  cohort_full: 'cohort_full',
};

export async function handleEnrollParticipants(body: unknown, deps: Deps): Promise<HandlerResult> {
  const { cohortId, entries } = (body ?? {}) as { cohortId?: unknown; entries?: unknown };
  if (typeof cohortId !== 'string' || !UUID_RE.test(cohortId)) return { status: 400, body: { error: 'bad_request' } };
  if (!Array.isArray(entries) || entries.length === 0) return { status: 400, body: { error: 'bad_request' } };
  if (entries.length > MAX_PER_CALL) return { status: 400, body: { error: 'too_many', max: MAX_PER_CALL } };

  // The course is looked up from the cohort, never from the call.
  const cohort = await deps.cohort(cohortId);
  if (!cohort) return { status: 404, body: { error: 'cohort_not_found' } };

  const auth = await deps.authorize(cohort.course_id);
  if (!auth.ok) {
    return auth.reason === 'forbidden'
      ? { status: 403, body: { error: 'forbidden' } }
      : { status: 401, body: { error: 'unauthorized' } };
  }

  const { valid, invalid } = normalizeEntries(entries);

  if (!auth.isAdmin) {
    const used = await deps.manualAddsLast24h(auth.userId);
    if (used + valid.length > INSTRUCTOR_DAILY_LIMIT) {
      return { status: 429, body: { error: 'daily_limit', remaining: Math.max(0, INSTRUCTOR_DAILY_LIMIT - used) } };
    }
  }

  let cfg: SiteConfig;
  try {
    cfg = await deps.siteConfig();
  } catch {
    // Invitation links and mail require the site's address.
    return { status: 503, body: { error: 'site_url_missing' } };
  }
  const course = await deps.course(cohort.course_id);
  if (!course) return { status: 404, body: { error: 'course_not_found' } };
  const stepwise = await deps.courseHasDrip(cohort.course_id).catch(() => false);

  const results: EntryResult[] = invalid.map((email) => ({ email, status: 'invalid' as const }));
  let mailOk = 0;
  let mailFailed = 0;

  for (const entry of valid) {
    let profile = await deps.findProfileByEmail(entry.email);
    let actionLink: string | null = null;
    let created = false;

    if (!profile) {
      const invited = await deps.invite(entry.email, entry.name);
      if (!invited) { results.push({ email: entry.email, status: 'failed' }); continue; }
      created = true;
      actionLink = inviteLink(cfg.siteUrl, invited.hashedToken);
      profile = (await deps.profile(invited.userId)) ?? { id: invited.userId, name: entry.name, unsubscribe_token: null };
    }

    let rpc: string;
    try {
      rpc = await deps.enroll(profile.id, cohortId, auth.userId);
    } catch (e) {
      console.error('[enroll-participants] enroll_participant failed:', e);
      rpc = 'failed';
    }
    let status: EnrollStatus = RPC_STATUS[rpc] ?? 'failed';

    if (status !== 'added') {
      // An account created only for this enrollment must not remain.
      if (created) await deps.deleteUser(profile.id).catch((e) => console.error('[enroll-participants] could not remove the new account:', e));
      results.push({ email: entry.email, status });
      continue;
    }

    const mail = buildWelcomeEmail({
      cfg, course, cohort,
      name: profile.name ?? entry.name,
      unsubscribeToken: profile.unsubscribe_token,
      variant: 'added',
      setPasswordUrl: actionLink,
      stepwise,
    });
    let sent = false;
    try {
      sent = (await deps.sendMail({
        from: cfg.from,
        to: entry.email,
        subject: mail.subject,
        html: mail.html,
        headers: { 'List-Unsubscribe': `<${mail.unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      })).ok;
    } catch (e) {
      console.error('[enroll-participants] could not send the email:', e);
    }
    if (sent) mailOk++; else mailFailed++;

    if (created && auth.isAdmin) status = 'invited';
    results.push(sent ? { email: entry.email, status } : { email: entry.email, status, mailFailed: true });
  }

  if (mailOk + mailFailed > 0) {
    // Log copy without the invitation link and without the recipient's name.
    const logCopy = buildWelcomeEmail({ cfg, course, cohort, name: null, unsubscribeToken: null, variant: 'added', stepwise });
    await deps.logSent({ subject: logCopy.subject, html: logCopy.html, courseId: cohort.course_id, succeeded: mailOk, failed: mailFailed })
      .catch((e) => console.warn('[enroll-participants] could not log to sent_emails:', e));
  }

  return { status: 200, body: { results } };
}
