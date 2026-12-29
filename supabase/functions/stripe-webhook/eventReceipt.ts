// Confirmation mail for a paid event signup.
//
// Free signups get their confirmation from `send-event-confirmation` (called by the browser). Paid signups only
// returned to a banner after Stripe, with no mail of their own, so the webhook sends the same template here.
// Distance selling rules (2 kap. 12 § distansavtalslagen) require a confirmation on a durable medium.
//
// The mail is a side effect: every failure is caught and logged, and never stops the fulfilment. The function
// is only called from `fulfilPaidSession` when *this* delivery moved the signup from pending to paid, so a
// redelivered Stripe event (already claimed via `stripe_events` and the conditional update) sends nothing twice.
// Dependencies are injected so the logic can be tested without Stripe or Supabase.

import { buildEventConfirmationEmail, type EventMailEvent } from '../_shared/emailTemplates.ts';
import { contentLang } from '../_shared/sitePaths.ts';
import { pickLanguage, type EmailLang } from '../_shared/emailI18n.ts';
import { consentFromMetadata, receiptNotice } from '../_shared/withdrawalConsent.ts';
import { insertBeforeFooter, sellerBlockHtml, sellerLines } from '../_shared/sellerInfo.ts';
import { escapeHtml } from '../_shared/escapeHtml.ts';
import type { SiteConfig } from '../_shared/config.ts';
import type { MailMessage, MailResult } from '../_shared/mail.ts';

import type { Db } from './fulfil.ts';

export interface PaidEventMailDeps {
  db: Db;
  getConfig: () => Promise<SiteConfig>;
  send: (message: MailMessage) => Promise<MailResult>;
}

export interface PaidEventMailInput {
  userId: string;
  eventId: string;
  eventDate: string;
  /** Stripe session metadata (carries the withdrawal consent). */
  metadata: Record<string, string> | null | undefined;
  /** Fallback recipient when the profile has no email. */
  customerEmail: string | null;
}

const EXEMPT = {
  sv: 'Enligt distansavtalslagen gäller ingen ångerrätt för träffar med fast datum.',
  en: 'Under the distance contracts rules there is no right of withdrawal for events held on a fixed date.',
} as const;

/** Adds the withdrawal information and the seller details to the event confirmation. Pure; escapes everything. */
export function decoratePaidEventMail(
  html: string,
  opts: { lang: EmailLang; metadata: Record<string, string> | null | undefined; cfg: Pick<SiteConfig, 'ownerName' | 'ownerAddress' | 'ownerOrgNr' | 'ownerVatNr'> },
): string {
  const para = (text: string) => `<p style="margin:16px 0 0;font-size:13px;line-height:1.7;color:#374151">${escapeHtml(text)}</p>`;
  const lang = contentLang(opts.lang);
  const blocks = [para(EXEMPT[lang])];
  const notice = receiptNotice(consentFromMetadata(opts.metadata), lang);
  if (notice) blocks.push(para(notice));
  blocks.push(sellerBlockHtml(sellerLines({
    name: opts.cfg.ownerName, address: opts.cfg.ownerAddress, orgNr: opts.cfg.ownerOrgNr, vatNr: opts.cfg.ownerVatNr,
  }, lang), escapeHtml));
  return insertBeforeFooter(html, blocks.join(''));
}

/** Sends the confirmation. Resolves to true when a mail was handed to the provider; never throws. */
export async function sendPaidEventConfirmation(deps: PaidEventMailDeps, input: PaidEventMailInput): Promise<boolean> {
  try {
    // Config is read here, not earlier: a missing SITE_URL may only stop this mail, never the signup.
    const cfg = await deps.getConfig();

    const { data: event } = await deps.db.from('events').select('*').eq('id', input.eventId).maybeSingle();
    if (!event) return false;

    const { data: profile } = await deps.db.from('profiles')
      .select('name, email, preferred_language').eq('id', input.userId).maybeSingle();
    const to: string | null = profile?.email || input.customerEmail || null;
    if (!to) return false;

    const lang = pickLanguage({ preferred: profile?.preferred_language, siteDefault: cfg.defaultLanguage });
    const mail = buildEventConfirmationEmail({
      lang, site: cfg, event: event as EventMailEvent, eventDate: input.eventDate,
      recipientName: profile?.name || to,
    });
    const html = decoratePaidEventMail(mail.html, { lang, metadata: input.metadata, cfg });

    const res = await deps.send({ from: cfg.from, to, subject: mail.subject, html });
    if (!res.ok) {
      console.error('Resend error (paid event confirmation):', res.bodyText);
      return false;
    }
    return true;
  } catch (e) {
    console.error('Failed to send paid event confirmation:', e);
    return false;
  }
}
