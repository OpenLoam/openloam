/**
 * Mail templates that follow the recipient's language. Pure functions: no calls, no time
 * except `year`, which can be passed in (tests). All interpolated text goes through `escapeHtml`;
 * subject lines and Discord text are plain text.
 */
import { escapeHtml } from './escapeHtml.ts';
import { EMAIL_TEXT, emailLocale, fill, type EmailLang } from './emailI18n.ts';
import { siteUrlFor } from './sitePaths.ts';

const TZ = 'Europe/Stockholm';

export interface MailSite {
  siteUrl:      string;
  siteDomain:   string;
  senderName:   string;
  contactEmail: string;
}

// ── Event confirmation ─────────────────────────────────────────────────────────

export interface EventMailEvent {
  title:            string;
  description?:     string | null;
  start_time?:      string | null;
  duration_minutes?: number | null;
  price_type?:      string | null;
  price_sek?:       number | null;
  location_type?:   string | null;
  location_name?:   string | null;
  location_url?:    string | null;
}

export interface EventConfirmationInput {
  lang:          EmailLang;
  site:          MailSite & { discordInviteUrl: string; discordVoiceUrl: string };
  event:         EventMailEvent;
  /** The event's date (ISO, DATE or timestamp). */
  eventDate:     string;
  recipientName: string;
  year?:         number;
}

export interface EventConfirmationMail {
  subject: string;
  html: string;
  discordTitle: string;
  discordDescription: string;
  formattedDate: string;
  formattedTime: string;
}

export function formatEventDate(iso: string, lang: EmailLang): string {
  return new Date(iso).toLocaleDateString(emailLocale(lang), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: TZ });
}

export function formatEventTime(iso: string, lang: EmailLang): string {
  return new Date(iso).toLocaleTimeString(emailLocale(lang), { hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

export function buildEventConfirmationEmail(i: EventConfirmationInput): EventConfirmationMail {
  const t = EMAIL_TEXT[i.lang];
  const { event, site } = i;
  const formattedDate = formatEventDate(i.eventDate, i.lang);
  const formattedTime = event.start_time ? formatEventTime(event.start_time, i.lang) : '';

  const channelNameRaw = event.location_name ?? t.event.defaultChannel;
  const channelUrlRaw  = event.location_url ?? site.discordVoiceUrl;
  const channelName = escapeHtml(channelNameRaw);
  const channelUrl  = escapeHtml(channelUrlRaw);
  const communityUrlRaw = siteUrlFor(site.siteUrl, 'community', i.lang);
  const communityUrl = escapeHtml(communityUrlRaw);
  const discordInvite = site.discordInviteUrl;
  const title = escapeHtml(event.title);
  const contact = escapeHtml(site.contactEmail);

  const priceText = event.price_type === 'free'
    ? t.event.free
    : event.price_type === 'donation'
    ? t.event.donation
    : event.price_sek ? fill(t.event.price, { amount: new Intl.NumberFormat(emailLocale(i.lang), { useGrouping: i.lang !== 'sv' }).format(Number(event.price_sek)) }) : '';

  const format = event.location_type === 'online'
    ? t.event.formatOnline
    : event.location_type === 'hybrid' ? t.event.formatHybrid : t.event.formatPhysical;

  const html = `
<div style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;color:#1a1a1a">
  <div style="background:#3d664b;padding:24px 32px;border-radius:8px 8px 0 0">
    <h1 style="margin:0;font-size:22px;color:#fff">${t.eventConfirmation.heading}</h1>
  </div>
  <div style="padding:32px;background:#fff;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px">
    <p style="margin:0 0 16px">${fill(t.eventConfirmation.hi, { name: escapeHtml(i.recipientName) })}</p>
    <p style="margin:0 0 24px">${fill(t.eventConfirmation.intro, { title })}</p>

    <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px;margin-bottom:24px">
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <tr><td style="padding:4px 0;color:#6b7280;width:120px">${t.event.rowEvent}</td><td style="padding:4px 0;font-weight:600">${title}</td></tr>
        <tr><td style="padding:4px 0;color:#6b7280">${t.event.rowDate}</td><td style="padding:4px 0">${escapeHtml(formattedDate)}</td></tr>
        ${formattedTime ? `<tr><td style="padding:4px 0;color:#6b7280">${t.event.rowTime}</td><td style="padding:4px 0">${escapeHtml(formattedTime)}</td></tr>` : ''}
        ${event.duration_minutes ? `<tr><td style="padding:4px 0;color:#6b7280">${t.event.rowLength}</td><td style="padding:4px 0">${fill(t.event.minutes, { n: event.duration_minutes })}</td></tr>` : ''}
        ${priceText ? `<tr><td style="padding:4px 0;color:#6b7280">${t.event.rowCost}</td><td style="padding:4px 0">${escapeHtml(priceText)}</td></tr>` : ''}
        <tr><td style="padding:4px 0;color:#6b7280">${t.event.rowFormat}</td><td style="padding:4px 0">${format}</td></tr>
      </table>
    </div>

    ${event.description ? `<p style="margin:0 0 24px;color:#4b5563;font-size:14px">${escapeHtml(event.description)}</p>` : ''}

    <p style="margin:0 0 16px;font-weight:600">${t.event.howToJoin}</p>
    <p style="margin:0 0 8px;font-size:14px;color:#4b5563">${fill(discordInvite ? t.eventConfirmation.heldInInvite : t.eventConfirmation.heldIn, { channelLink: `<a href="${channelUrl}" style="color:#5865F2;font-weight:600">${channelName}</a>` })}</p>

    <div style="margin:24px 0;display:flex;gap:12px;flex-wrap:wrap">
      <a href="${channelUrl}" style="display:inline-block;background:#5865F2;color:#fff;font-weight:600;padding:12px 20px;border-radius:8px;text-decoration:none;font-size:14px">➡ ${channelName}</a>
      ${discordInvite ? `<a href="${escapeHtml(discordInvite)}" style="display:inline-block;background:#5865F2;color:#fff;font-weight:600;padding:12px 20px;border-radius:8px;text-decoration:none;font-size:14px;opacity:0.85">${t.eventConfirmation.joinDiscord}</a>` : ''}
      <a href="${communityUrl}" style="display:inline-block;background:#3d664b;color:#fff;font-weight:600;padding:12px 20px;border-radius:8px;text-decoration:none;font-size:14px">${t.event.community}</a>
    </div>

    <p style="margin:24px 0 0;font-size:13px;color:#9ca3af">${fill(t.eventConfirmation.questions, { mailLink: `<a href="mailto:${contact}" style="color:#3d664b">${contact}</a>` })}</p>

    <div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280">
      <p style="margin:0">© ${i.year ?? new Date().getFullYear()} ${escapeHtml(site.senderName)} · <a href="${escapeHtml(site.siteUrl)}" style="color:#6b7280">${escapeHtml(site.siteDomain)}</a></p>
    </div>
  </div>
</div>`;

  const discordDescription = `**${t.event.rowDate}:** ${formattedDate}${formattedTime ? `\n**${t.event.rowTime}:** ${formattedTime}` : ''}${event.duration_minutes ? `\n**${t.event.rowLength}:** ${fill(t.event.minutes, { n: event.duration_minutes })}` : ''}\n\n${fill(t.eventConfirmation.dmSeeYou, { channelLink: `[${channelNameRaw}](${channelUrlRaw})` })}\n[${t.event.community}](${communityUrlRaw})`;

  return {
    subject: fill(t.eventConfirmation.subject, { title: event.title, date: formattedDate }),
    html,
    discordTitle: fill(t.eventConfirmation.dmTitle, { title: event.title }),
    discordDescription,
    formattedDate,
    formattedTime,
  };
}

// ── Event reminder ──────────────────────────────────────────────────────────

export interface EventReminderInput {
  lang:          EmailLang;
  site:          MailSite & { discordVoiceUrl: string };
  reminderType:  '24h' | '1h';
  eventTitle:    string;
  startTime:     string;
  locationName:  string | null;
  locationUrl:   string | null;
  locationType:  string;
  durationMinutes: number | null;
  year?:         number;
}

function eventReminderFmt(iso: string, lang: EmailLang, opts: Intl.DateTimeFormatOptions): string {
  return new Date(iso).toLocaleString(emailLocale(lang), { timeZone: TZ, ...opts });
}

export function buildEventReminderEmail(i: EventReminderInput): { subject: string; html: string } {
  const t = EMAIL_TEXT[i.lang];
  const is1h = i.reminderType === '1h';
  const channelName = escapeHtml(i.locationName ?? t.event.defaultChannel);
  const channelUrl  = escapeHtml(i.locationUrl ?? i.site.discordVoiceUrl);
  const communityUrl = escapeHtml(siteUrlFor(i.site.siteUrl, 'community', i.lang));
  const title = escapeHtml(i.eventTitle);

  const dateStr = eventReminderFmt(i.startTime, i.lang, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const timeStr = eventReminderFmt(i.startTime, i.lang, { hour: '2-digit', minute: '2-digit' });

  const heading = is1h ? t.eventReminder.heading1h : t.eventReminder.heading24h;
  const intro = is1h ? fill(t.eventReminder.intro1h, { title }) : fill(t.eventReminder.intro24h, { title });
  const format = i.locationType === 'online' ? t.event.formatOnline : i.locationType === 'hybrid' ? t.event.formatHybrid : t.event.formatPhysical;

  const html = `
<div style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;color:#1a1a1a">
  <div style="background:#3d664b;padding:24px 32px;border-radius:8px 8px 0 0">
    <h1 style="margin:0;font-size:22px;color:#fff">${heading}</h1>
  </div>
  <div style="padding:32px;background:#fff;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px">
    <p style="margin:0 0 24px">${intro}</p>

    <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px;margin-bottom:24px">
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <tr><td style="padding:4px 0;color:#6b7280;width:120px">${t.event.rowEvent}</td><td style="padding:4px 0;font-weight:600">${title}</td></tr>
        <tr><td style="padding:4px 0;color:#6b7280">${t.event.rowDate}</td><td style="padding:4px 0">${escapeHtml(dateStr)}</td></tr>
        <tr><td style="padding:4px 0;color:#6b7280">${t.event.rowTime}</td><td style="padding:4px 0">${escapeHtml(timeStr)}</td></tr>
        ${i.durationMinutes ? `<tr><td style="padding:4px 0;color:#6b7280">${t.event.rowLength}</td><td style="padding:4px 0">${fill(t.event.minutes, { n: i.durationMinutes })}</td></tr>` : ''}
        <tr><td style="padding:4px 0;color:#6b7280">${t.event.rowFormat}</td><td style="padding:4px 0">${format}</td></tr>
      </table>
    </div>

    <p style="margin:0 0 16px;font-weight:600">${t.event.howToJoin}</p>
    <p style="margin:0 0 8px;font-size:14px;color:#4b5563">
      ${fill(t.eventReminder.heldIn, { channelLink: `<a href="${channelUrl}" style="color:#5865F2;font-weight:600">${channelName}</a>` })}
    </p>

    <div style="margin:24px 0;display:flex;gap:12px;flex-wrap:wrap">
      <a href="${channelUrl}" style="display:inline-block;background:#5865F2;color:#fff;font-weight:600;padding:12px 20px;border-radius:8px;text-decoration:none;font-size:14px">➡ ${channelName}</a>
      <a href="${communityUrl}" style="display:inline-block;background:#3d664b;color:#fff;font-weight:600;padding:12px 20px;border-radius:8px;text-decoration:none;font-size:14px">${t.event.community}</a>
    </div>

    <div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280">
      <p style="margin:0">© ${i.year ?? new Date().getFullYear()} ${escapeHtml(i.site.senderName)} · <a href="${escapeHtml(i.site.siteUrl)}" style="color:#6b7280">${escapeHtml(i.site.siteDomain)}</a></p>
    </div>
  </div>
</div>`;

  const subject = is1h ? fill(t.eventReminder.subject1h, { title: i.eventTitle, time: timeStr }) : fill(t.eventReminder.subject24h, { title: i.eventTitle, time: timeStr });
  return { subject, html };
}

export function buildEventReminderDm(i: EventReminderInput): { title: string; description: string } {
  const t = EMAIL_TEXT[i.lang];
  const channelName = i.locationName ?? t.event.defaultChannel;
  const channelUrl  = i.locationUrl ?? i.site.discordVoiceUrl;
  const timeStr = eventReminderFmt(i.startTime, i.lang, { hour: '2-digit', minute: '2-digit' });
  const dateStr = eventReminderFmt(i.startTime, i.lang, { weekday: 'long', day: 'numeric', month: 'long' });
  const title = i.reminderType === '1h' ? fill(t.eventReminder.dmTitle1h, { title: i.eventTitle }) : fill(t.eventReminder.dmTitle24h, { title: i.eventTitle });
  const description = [
    `**${t.event.rowDate}:** ${dateStr}`,
    `**${t.event.rowTime}:** ${timeStr}`,
    i.durationMinutes ? `**${t.event.rowLength}:** ${fill(t.event.minutes, { n: i.durationMinutes })}` : '',
    '',
    fill(t.eventReminder.dmSeeYou, { channelLink: `[${channelName}](${channelUrl})` }),
    `[${t.event.community}](${siteUrlFor(i.site.siteUrl, 'community', i.lang)})`,
  ].filter((l) => l !== null).join('\n');
  return { title, description };
}

// ── Service confirmation (stripe-webhook) ──────────────────────────────────────

export interface ServiceConfirmationInput {
  lang:         EmailLang;
  site:         MailSite;
  firstName:    string | null;
  serviceTitle: string;
  bookingUrl:   string | null;
  serviceUrl:   string;
  unsubUrl:     string;
  year?:        number;
}

export function buildServiceConfirmationEmail(i: ServiceConfirmationInput): { subject: string; html: string } {
  const t = EMAIL_TEXT[i.lang].serviceConfirmation;
  const { site } = i;
  const sender = escapeHtml(site.senderName);
  const domain = escapeHtml(site.siteDomain);
  const siteUrl = escapeHtml(site.siteUrl);
  const serviceUrl = escapeHtml(i.serviceUrl);
  const contact = escapeHtml(site.contactEmail);
  const name = escapeHtml(i.firstName ?? t.fallbackName);

  const bookingSection = i.bookingUrl
    ? `
      <div style="background:#d9e8e1;border-left:3px solid #558264;border-radius:0 8px 8px 0;padding:20px 24px;margin-bottom:24px">
        <p style="margin:0 0 8px 0;font-size:14px;font-weight:bold;color:#274932">${t.bookTitle}</p>
        <p style="margin:0 0 12px 0;font-size:14px;line-height:1.7;color:#374151">
          ${t.bookIntro}
        </p>
        <a href="${escapeHtml(i.bookingUrl)}"
           style="display:inline-block;background:#274932;color:#ffffff;text-decoration:none;padding:10px 24px;border-radius:6px;font-size:14px;font-weight:bold;margin-right:12px">
          ${t.bookButton}
        </a>
        <a href="${serviceUrl}"
           style="display:inline-block;color:#274932;text-decoration:underline;font-size:14px;margin-top:8px">
          ${fill(t.openOnSite, { domain })}
        </a>
      </div>`
    : `
      <div style="margin-bottom:24px">
        <a href="${serviceUrl}"
           style="display:inline-block;background:#274932;color:#ffffff;text-decoration:none;padding:10px 24px;border-radius:6px;font-size:14px;font-weight:bold">
          ${fill(t.openOnSite, { domain })} →
        </a>
      </div>`;

  const html = `<!DOCTYPE html>
  <html lang="${i.lang}">
  <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;padding:0;background:#eaf6f0;font-family:Georgia,serif">
    <div style="max-width:600px;margin:40px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
      <div style="background:linear-gradient(135deg,#274932,#497959);padding:32px 40px;text-align:center">
        <p style="margin:0;color:#b8d9c3;font-size:13px;letter-spacing:.08em;text-transform:uppercase">${sender}</p>
        <h1 style="margin:8px 0 0;color:#d4f7e3;font-size:22px;font-weight:normal;letter-spacing:.02em">${t.heading}</h1>
      </div>
      <div style="padding:40px 40px 32px">
        <p style="margin:0 0 20px 0;font-size:15px;line-height:1.7;color:#374151">
          ${fill(t.intro, { name, title: escapeHtml(i.serviceTitle), sender })}
        </p>
        ${bookingSection}
        <p style="margin:0;font-size:15px;color:#374151">
          ${t.signoff}<br>
          <strong>${sender}</strong>
        </p>
      </div>
      <div style="padding:20px 40px 32px;border-top:1px solid #c8ddd2;font-size:12px;color:#6b7280;line-height:1.8">
        <p style="margin:0 0 4px 0">
          <strong>${sender}</strong> |
          <a href="${siteUrl}" style="color:#6b7280">${domain}</a>
        </p>
        <p style="margin:0 0 4px 0">
          <a href="${i.unsubUrl}" style="color:#6b7280">${t.unsubscribe}</a> ·
          <a href="${escapeHtml(siteUrlFor(site.siteUrl, 'appProfile', i.lang))}" style="color:#6b7280">${t.emailSettings}</a>
        </p>
        <p style="margin:0">© ${i.year ?? new Date().getFullYear()} ${sender} · ${contact}</p>
      </div>
    </div>
  </body>
  </html>`;

  return { subject: fill(t.subject, { title: i.serviceTitle }), html };
}

// ── Freebie ──────────────────────────────────────────────────────────────────

export function buildFreebieFooter(lang: EmailLang, token: string, cfg: MailSite, year = new Date().getFullYear()): string {
  const unsubUrl = siteUrlFor(cfg.siteUrl, 'unsubscribe', lang) + '?token=' + encodeURIComponent(token) + '&category=nyheter';
  const sender = escapeHtml(cfg.senderName);
  return '<div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.8">'
    + '<p style="margin:0 0 4px 0"><strong>' + sender + '</strong> | <a href="' + escapeHtml(cfg.siteUrl) + '" style="color:#6b7280">' + escapeHtml(cfg.siteDomain) + '</a></p>'
    + '<p style="margin:0 0 4px 0"><a href="' + unsubUrl + '" style="color:#6b7280">' + EMAIL_TEXT[lang].freebie.unsubNews + '</a></p>'
    + '<p style="margin:0">© ' + year + ' ' + sender + ' · ' + escapeHtml(cfg.contactEmail) + '</p>'
    + '</div>';
}

/** Confirmation block inside the freebie mail; empty when no consent is pending. */
function inlineConfirmBlock(lang: EmailLang, confirmUrl: string | undefined): string {
  if (!confirmUrl) return '';
  const t = EMAIL_TEXT[lang].newsletterConfirm;
  return '<div style="margin:24px 0;padding:16px;border:1px solid #e5e7eb;border-radius:8px">'
    + '<p style="margin:0 0 8px 0"><strong>' + t.inlineHeading + '</strong></p>'
    + '<p style="margin:0 0 16px 0">' + t.inlineIntro + '</p>'
    + '<p style="margin:0"><a href="' + escapeHtml(confirmUrl) + '" style="' + BUTTON + '">' + t.button + '</a></p>'
    + '</div>';
}

const BUTTON = 'background:#4f46e5;color:white;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block';

export function buildFreebiePdfEmail(i: {
  lang: EmailLang; site: MailSite; name: string | null | undefined; title: string;
  downloadUrl: string; unsubToken: string; year?: number;
  /** Link that confirms the newsletter consent; omitted when none is pending. */
  confirmUrl?: string;
}): { subject: string; html: string } {
  const t = EMAIL_TEXT[i.lang].freebie;
  const greeting = i.name ? fill(t.greetingNamed, { name: escapeHtml(i.name) }) : t.greeting;
  const footer = buildFreebieFooter(i.lang, i.unsubToken, i.site, i.year);
  const html = '<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">'
    + '<h2 style="color:#111827">' + t.pdfHeading + '</h2>'
    + '<p>' + greeting + '</p>'
    + '<p>' + fill(t.pdfIntro, { title: escapeHtml(i.title) }) + '</p>'
    + '<p style="margin:32px 0">'
    + '<a href="' + escapeHtml(i.downloadUrl) + '" style="' + BUTTON + '">' + t.pdfButton + '</a>'
    + '</p>'
    + '<p style="color:#6b7280;font-size:14px">' + t.pdfValid + '</p>'
    + inlineConfirmBlock(i.lang, i.confirmUrl)
    + footer
    + '</div>';
  return { subject: fill(t.pdfSubject, { title: i.title }), html };
}

export function buildFreebieCourseEmail(i: {
  lang: EmailLang; site: MailSite; name: string | null | undefined; courseTitle: string;
  courseUrl: string; signupUrl: string; hasAccount: boolean; unsubToken: string; year?: number;
  /** Account exists but no course seat was given: thanks for registering instead of access. */
  seatMissing?: boolean;
  /** Link that confirms the newsletter consent; omitted when none is pending. */
  confirmUrl?: string;
}): { subject: string; html: string } {
  const t = EMAIL_TEXT[i.lang].freebie;
  const greeting = i.name ? fill(t.greetingNamed, { name: escapeHtml(i.name) }) : t.greeting;
  const footer = buildFreebieFooter(i.lang, i.unsubToken, i.site, i.year);
  const signup = escapeHtml(i.signupUrl);
  if (i.seatMissing) {
    const html = '<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">'
      + '<h2 style="color:#111827">' + t.seatHeading + '</h2>'
      + '<p>' + greeting + '</p>'
      + '<p>' + fill(t.seatIntro, { title: escapeHtml(i.courseTitle) }) + '</p>'
      + '<p>' + t.seatBody + '</p>'
      + inlineConfirmBlock(i.lang, i.confirmUrl)
      + footer
      + '</div>';
    return { subject: fill(t.seatSubject, { title: i.courseTitle }), html };
  }
  const ctaHtml = i.hasAccount
    ? '<p style="margin:32px 0"><a href="' + escapeHtml(i.courseUrl) + '" style="' + BUTTON + '">' + t.courseButton + '</a></p>'
    : '<p>' + fill(t.needAccount, { link: '<a href="' + signup + '">' + signup + '</a>' }) + '</p>'
      + '<p style="margin:32px 0"><a href="' + signup + '" style="' + BUTTON + '">' + t.createAccount + '</a></p>';
  const html = '<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">'
    + '<h2 style="color:#111827">' + t.courseHeading + '</h2>'
    + '<p>' + greeting + '</p>'
    + '<p>' + fill(t.courseIntro, { title: escapeHtml(i.courseTitle) }) + '</p>'
    + ctaHtml
    + inlineConfirmBlock(i.lang, i.confirmUrl)
    + footer
    + '</div>';
  return { subject: fill(t.courseSubject, { title: i.courseTitle }), html };
}

// ── Confirmation of newsletter consent ────────────────────────────────

/** Stand-alone mail, e.g. after a Cal.com booking. Transactional: no unsubscribe footer. */
export function buildNewsletterConfirmEmail(i: {
  lang: EmailLang; site: MailSite; name: string | null | undefined; confirmUrl: string; year?: number;
}): { subject: string; html: string } {
  const t = EMAIL_TEXT[i.lang].newsletterConfirm;
  const f = EMAIL_TEXT[i.lang].freebie;
  const greeting = i.name ? fill(f.greetingNamed, { name: escapeHtml(i.name) }) : f.greeting;
  const sender = escapeHtml(i.site.senderName);
  const html = '<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">'
    + '<h2 style="color:#111827">' + t.heading + '</h2>'
    + '<p>' + greeting + '</p>'
    + '<p>' + t.intro + '</p>'
    + '<p style="margin:32px 0"><a href="' + escapeHtml(i.confirmUrl) + '" style="' + BUTTON + '">' + t.button + '</a></p>'
    + '<p style="color:#6b7280;font-size:14px">' + t.ignore + '</p>'
    + '<div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.8">'
    + '<p style="margin:0">© ' + (i.year ?? new Date().getFullYear()) + ' ' + sender + ' · ' + escapeHtml(i.site.contactEmail) + '</p>'
    + '</div>'
    + '</div>';
  return { subject: t.subject, html };
}

// ── Campaign send footer (the admin's text is left untouched) ────────────────────

export function buildCampaignFooter(i: {
  lang: EmailLang; token: string; category: 'nyheter' | 'marknadsforing'; site: MailSite; year?: number;
}): string {
  const t = EMAIL_TEXT[i.lang].campaignFooter;
  const unsubUrl = siteUrlFor(i.site.siteUrl, 'unsubscribe', i.lang) + '?token=' + encodeURIComponent(i.token) + '&category=' + i.category;
  const sender = escapeHtml(i.site.senderName);
  const siteUrl = escapeHtml(i.site.siteUrl);
  return `<div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.8">
    <p style="margin:0 0 4px 0"><strong>${sender}</strong> | <a href="${siteUrl}" style="color:#6b7280">${escapeHtml(i.site.siteDomain)}</a></p>
    <p style="margin:0 0 4px 0">
      <a href="${unsubUrl}" style="color:#6b7280">${i.category === 'nyheter' ? t.unsubNews : t.unsubCampaign}</a> ·
      <a href="${escapeHtml(siteUrlFor(i.site.siteUrl, 'appProfile', i.lang))}" style="color:#6b7280">${t.manage}</a>
    </p>
    <p style="margin:0">© ${i.year ?? new Date().getFullYear()} ${sender} · ${escapeHtml(i.site.contactEmail)}</p>
  </div>`;
}
