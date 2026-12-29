/**
 * send-scheduled-emails: sends the mailings (Admin → Email) and campaign emails whose time has come.
 * Called every fifth minute by pg_cron (scripts/setup/cron.sql) with CRON_SECRET as bearer.
 *
 * The database decides what is due and reserves it (claim_scheduled_emails) before anything is sent, so two
 * runs never send the same one. One at a time is reserved: if a run is cut off, only that one is left as
 * 'sending'. It is never repeated, since some recipients may already have it.
 */
import { notConfiguredBody } from '../_shared/integration.ts';
import type { Mailing, MailingResult } from '../_shared/mailing.ts';
import { timingSafeEqual } from '../_shared/platformSignature.ts';

/** No new email is started after this; the next run takes the rest. */
export const TIME_BUDGET_MS = 60_000;
const MAX_ROUNDS = 20;

export interface Claimed { kind: 'mailing' | 'campaign'; id: string }
export interface ScheduledRow {
  id: string; subject: string; html: string; subject_en: string; html_en: string; recipient_type: string;
  course_id: string | null; campaign_id: string | null; from_name: string; from_email: string; email_type: string;
  /** Missing before migration 20261229150000. */
  translations?: unknown;
}
export interface MailingOutcome { status: 'sent' | 'failed'; succeeded: number; failed: number; error: string | null }

export interface Deps {
  cronSecret: string;
  mailConfigured(): boolean;
  /** At most one of each kind. */
  claim(): Promise<Claimed[]>;
  mailing(id: string): Promise<ScheduledRow>;
  sendMailing(mailing: Mailing): Promise<MailingResult>;
  finishMailing(id: string, outcome: MailingOutcome): Promise<void>;
  /** Sends and stores the outcome itself. */
  sendCampaign(id: string): Promise<void>;
  failCampaign(id: string): Promise<void>;
  now?(): number;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

async function runMailing(id: string, deps: Deps): Promise<boolean> {
  let outcome: MailingOutcome;
  try {
    const r = await deps.mailing(id);
    const res = await deps.sendMailing({
      subject: r.subject, html: r.html, subjectEn: r.subject_en, htmlEn: r.html_en, translations: r.translations, recipientType: r.recipient_type,
      courseId: r.course_id, campaignId: r.campaign_id, fromName: r.from_name, fromEmail: r.from_email, emailType: r.email_type,
    });
    outcome = {
      status: res.succeeded > 0 ? 'sent' : 'failed',
      succeeded: res.succeeded,
      failed: res.failed,
      error: res.total === 0 ? 'no_recipients' : res.mailError,
    };
  } catch (e) {
    console.error('[send-scheduled-emails] mailing', id, e);
    outcome = { status: 'failed', succeeded: 0, failed: 0, error: e instanceof Error ? e.message : String(e) };
  }
  await deps.finishMailing(id, outcome);
  return outcome.status === 'sent';
}

async function runCampaign(id: string, deps: Deps): Promise<boolean> {
  try {
    await deps.sendCampaign(id);
    return true;
  } catch (e) {
    console.error('[send-scheduled-emails] campaign email', id, e);
    await deps.failCampaign(id);
    return false;
  }
}

export async function handleScheduled(req: Request, deps: Deps): Promise<Response> {
  const auth = req.headers.get('Authorization') ?? '';
  const provided = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!deps.cronSecret || !timingSafeEqual(provided, deps.cronSecret)) return json({ error: 'Ej behörig.', code: 'unauthorized' }, 401);
  // Before anything is reserved, so that it can go out once the key is in place.
  if (!deps.mailConfigured()) return json(notConfiguredBody('mail'), 503);

  const now = deps.now ?? Date.now;
  const start = now();
  const totals = { sent: 0, failed: 0 };
  try {
    for (let round = 0; round < MAX_ROUNDS && now() - start < TIME_BUDGET_MS; round++) {
      const claimed = await deps.claim();
      if (claimed.length === 0) break;
      for (const c of claimed) {
        const ok = c.kind === 'mailing' ? await runMailing(c.id, deps) : await runCampaign(c.id, deps);
        if (ok) totals.sent++; else totals.failed++;
      }
    }
    return json(totals);
  } catch (e) {
    console.error('[send-scheduled-emails]', e);
    return json({ error: 'scheduled_failed', ...totals }, 500);
  }
}
