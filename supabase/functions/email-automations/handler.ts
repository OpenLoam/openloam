/**
 * email-automations: sends the automatic emails that are due. Called once an hour by
 * pg_cron (scripts/setup/cron.sql) with CRON_SECRET as bearer.
 *
 * The database decides who gets what and reserves each mail before it is sent (claim_email_automations),
 * so two runs at the same time never send the same mail. A reserved mail ends as
 *  - sent:    the provider accepted it
 *  - failed:  the provider refused it; the database lets it be tried again, at most three times
 *  - skipped: the recipient has not agreed to that kind of mail
 *  - sending: the connection broke during the send, so nobody knows; it is never repeated
 */
import type { SiteConfig } from '../_shared/config.ts';
import { emailLang } from '../_shared/emailI18n.ts';
import { buildFooter, unsubscribeUrl } from '../_shared/emailFooter.ts';
import { buildPersonalizer, mailVersions, type PersonalizeDb } from '../_shared/emailPersonalize.ts';
import { notConfiguredBody } from '../_shared/integration.ts';
import { countBatch, type MailMessage, type MailResult } from '../_shared/mail.ts';
import { timingSafeEqual } from '../_shared/platformSignature.ts';
import type { SentEmailRow } from '../_shared/sentEmailLog.ts';
import { siteUrlFor } from '../_shared/sitePaths.ts';

export const RUN_LIMIT = 100;
const BATCH_SIZE = 50;

export interface ClaimedMail {
  log_id: string;
  automation_id: string;
  trigger_type: 'enrolled' | 'course_completed' | 'before_event';
  template_id: string;
  user_id: string;
  email: string;
  unsubscribe_token: string | null;
  preferred_language: string | null;
  /** The course, or for before_event the event. */
  ref_id: string;
  starts_at: string | null;
}

export interface Template { id: string; subject: string; subject_en: string; html: string; html_en: string; email_type: string; translations?: unknown }
export interface EventInfo { id: string; title: string; title_en: string | null; translations?: unknown; location_url: string | null }

export interface Deps {
  cronSecret: string;
  mailConfigured(): boolean;
  siteConfig(): Promise<SiteConfig>;
  claim(limit: number): Promise<ClaimedMail[]>;
  finish(sent: string[], failed: string[], skipped: string[]): Promise<void>;
  templates(ids: string[]): Promise<Template[]>;
  events(ids: string[]): Promise<EventInfo[]>;
  courseLanguages(ids: string[]): Promise<Map<string, string>>;
  /** Keeps only those who may get the category (marketingConsent.ts). Throws rather than guessing. */
  filterConsent(category: string, mails: ClaimedMail[]): Promise<ClaimedMail[]>;
  personalizeDb: PersonalizeDb;
  sendBatch(messages: MailMessage[]): Promise<MailResult>;
  logSent(row: SentEmailRow): Promise<void>;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

const unique = (ids: string[]) => [...new Set(ids)];

export async function handleAutomations(req: Request, deps: Deps): Promise<Response> {
  const auth = req.headers.get('Authorization') ?? '';
  const provided = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!deps.cronSecret || !timingSafeEqual(provided, deps.cronSecret)) return json({ error: 'Ej behörig.', code: 'unauthorized' }, 401);
  // Before anything is reserved: a missing key must not use up the attempts.
  if (!deps.mailConfigured()) return json(notConfiguredBody('mail'), 503);

  const cfg = await deps.siteConfig();
  const claimed = await deps.claim(RUN_LIMIT);
  const totals = { sent: 0, failed: 0, skipped: 0 };
  if (claimed.length === 0) return json(totals);

  const open = new Set(claimed.map((m) => m.log_id));
  const finish = async (sent: string[], failed: string[], skipped: string[]) => {
    for (const id of [...sent, ...failed, ...skipped]) open.delete(id);
    totals.sent += sent.length; totals.failed += failed.length; totals.skipped += skipped.length;
    await deps.finish(sent, failed, skipped);
  };

  try {
    const isEvent = (m: ClaimedMail) => m.trigger_type === 'before_event';
    const [templates, events, courseLang] = await Promise.all([
      deps.templates(unique(claimed.map((m) => m.template_id))),
      deps.events(unique(claimed.filter(isEvent).map((m) => m.ref_id))),
      deps.courseLanguages(unique(claimed.filter((m) => !isEvent(m)).map((m) => m.ref_id))),
    ]);
    const templateById = new Map(templates.map((t) => [t.id, t]));
    const eventById = new Map(events.map((e) => [e.id, e]));

    // One group per rule, course/event and event date: they share everything but the recipient.
    const groups = new Map<string, ClaimedMail[]>();
    for (const m of claimed) {
      const key = [m.automation_id, m.ref_id, m.starts_at ?? ''].join('|');
      groups.set(key, [...(groups.get(key) ?? []), m]);
    }

    for (const mails of groups.values()) {
      const first = mails[0];
      const tpl = templateById.get(first.template_id);
      const event = isEvent(first) ? eventById.get(first.ref_id) : undefined;
      // An empty template or a deleted event: nothing sensible to send.
      if (!tpl || !tpl.subject.trim() || !tpl.html.trim() || (isEvent(first) && !event)) {
        await finish([], mails.map((m) => m.log_id), []);
        continue;
      }

      const allowed = await deps.filterConsent(tpl.email_type, mails);
      const allowedIds = new Set(allowed.map((m) => m.log_id));
      const skipped = mails.filter((m) => !allowedIds.has(m.log_id)).map((m) => m.log_id);
      if (skipped.length) await finish([], [], skipped);
      if (allowed.length === 0) continue;

      const defaultLang = emailLang(isEvent(first) ? cfg.defaultLanguage : courseLang.get(first.ref_id));
      const versions = mailVersions(tpl.translations);
      const personalize = await buildPersonalizer(deps.personalizeDb, {
        subject: tpl.subject,
        html: tpl.html,
        subjectEn: tpl.subject_en,
        htmlEn: tpl.html_en,
        versions,
        recipients: allowed.map((m) => ({ id: m.user_id, isLead: false })),
        courseId: isEvent(first) ? null : first.ref_id,
        event: event && first.starts_at
          ? { title: event.title, titleEn: event.title_en, translations: event.translations, startsAt: first.starts_at, url: event.location_url || siteUrlFor(cfg.siteUrl, 'community', defaultLang) }
          : null,
        defaultLang,
        siteName: cfg.siteName,
        siteUrl: cfg.siteUrl,
        discordInviteUrl: cfg.discordInviteUrl,
      });

      const canUnsub = tpl.email_type !== 'kursinfo';
      const result = { ok: 0, failed: 0 };
      for (let i = 0; i < allowed.length; i += BATCH_SIZE) {
        const batch = allowed.slice(i, i + BATCH_SIZE);
        const messages = batch.map((m): MailMessage => {
          const personal = personalize(m.user_id);
          const { lang } = personal;
          const token = m.unsubscribe_token ?? '';
          return {
            from: cfg.from,
            to: m.email,
            subject: personal.subject,
            html: personal.html + buildFooter(token, tpl.email_type, cfg.senderName, cfg.siteUrl, cfg.siteDomain, cfg.contactEmail, lang),
            ...(canUnsub && token
              ? { headers: { 'List-Unsubscribe': `<${unsubscribeUrl(cfg.siteUrl, token, tpl.email_type, lang)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }
              : {}),
          };
        });

        let res: MailResult;
        try {
          res = await deps.sendBatch(messages);
        } catch (e) {
          // The mails may have gone out: leave them reserved, so that nobody gets them twice.
          console.error('[email-automations] connection lost during the send:', batch.length, 'mails', e);
          for (const m of batch) open.delete(m.log_id);
          result.failed += batch.length;
          continue;
        }
        const okAt = (j: number) => (res.items ? res.items[j]?.ok === true : res.ok);
        const sent = batch.filter((_, j) => okAt(j)).map((m) => m.log_id);
        const failed = batch.filter((_, j) => !okAt(j)).map((m) => m.log_id);
        if (failed.length) console.error('[email-automations] refused:', failed.length, 'HTTP', res.status, countBatch(res, batch.length).error);
        result.ok += sent.length; result.failed += failed.length;
        await finish(sent, failed, []);
      }

      await deps.logSent({
        subject: tpl.subject,
        html: tpl.html,
        subject_en: tpl.html_en.trim() ? tpl.subject_en || null : null,
        html_en: tpl.html_en.trim() ? tpl.html_en : null,
        ...(Object.keys(versions).length ? { translations: versions } : {}),
        from_name: cfg.senderName,
        from_email: cfg.senderEmail,
        recipient_type: isEvent(first) ? 'event' : 'course',
        course_id: isEvent(first) ? null : first.ref_id,
        recipient_count: allowed.length,
        succeeded: result.ok,
        failed: result.failed,
        email_type: tpl.email_type,
      });
    }
    return json(totals);
  } catch (e) {
    console.error('[email-automations]', e);
    // Whatever was never handed to the mail provider can safely be tried again.
    if (open.size) await finish([], [...open], []).catch((err) => console.error('[email-automations] could not release:', err));
    return json({ error: 'automations_failed', ...totals }, 500);
  }
}
