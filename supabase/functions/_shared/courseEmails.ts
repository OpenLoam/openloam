/**
 * Course mail built by the cron functions and stripe-webhook: a module opens tomorrow, a participant has been
 * away for a while, a course has been paid for. Pure functions; the language is the course's (`courses.language`).
 */
import type { SiteConfig } from './config.ts';
import { EMAIL_TEXT, emailLang, emailLocale, fill } from './emailI18n.ts';
import { escapeHtml } from './escapeHtml.ts';
import { siteUrlFor } from './sitePaths.ts';

type Site = Pick<SiteConfig, 'siteUrl' | 'siteDomain' | 'senderName' | 'contactEmail'>;
export interface CourseMail { subject: string; html: string }

// ── A module opens tomorrow (drip-reminder) ───────────────────────────────────

export interface ModuleReminder {
  course_language: string | null;
  course_title: string;
  course_slug: string;
  module_title: string;
  /** ISO string from PostgreSQL. */
  unlock_at: string;
}

export function buildModuleReminderEmail(r: ModuleReminder, cfg: Site): CourseMail {
  const lang = emailLang(r.course_language);
  const t = EMAIL_TEXT[lang].moduleReminder;
  const courseUrl = siteUrlFor(cfg.siteUrl, 'appCourse', lang, r.course_slug);
  const date = new Date(r.unlock_at).toLocaleDateString(emailLocale(lang), { day: 'numeric', month: 'long', year: 'numeric' });

  const body = `
<div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#111827">
  <h2 style="font-size:20px;font-weight:700;margin-bottom:8px">
    ${t.heading}
  </h2>
  <p style="margin:0 0 16px 0;color:#374151">
    ${fill(t.intro, { course: escapeHtml(r.course_title), module: escapeHtml(r.module_title), date })}
  </p>
  <p style="margin:0 0 24px 0;color:#374151">
    ${t.body}
  </p>
  <a href="${courseUrl}"
     style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;
            padding:10px 20px;border-radius:6px;font-weight:600">
    ${t.button}
  </a>
</div>`;

  const footer = `
<div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;
            font-size:12px;color:#6b7280;line-height:1.8">
  <p style="margin:0 0 4px 0">
    <strong>${cfg.senderName}</strong> |
    <a href="${cfg.siteUrl}" style="color:#6b7280">${cfg.siteDomain}</a>
  </p>
  <p style="margin:0 0 4px 0">
    <a href="${siteUrlFor(cfg.siteUrl, 'appProfile', lang)}" style="color:#6b7280">${EMAIL_TEXT[lang].footer.manage}</a>
  </p>
  <p style="margin:0">© ${new Date().getFullYear()} ${cfg.senderName} · ${cfg.contactEmail}</p>
</div>`;

  return { subject: fill(t.subject, { module: r.module_title }), html: body + footer };
}

// ── A participant has been away for a while (inactivity-reminder) ─────────────

export interface InactivityReminder {
  course_language: string | null;
  course_title: string;
  course_slug: string;
  never_started: boolean;
  unsubscribe_token: string;
}

export function buildInactivityEmail(r: InactivityReminder, cfg: Site): CourseMail {
  const lang = emailLang(r.course_language);
  const t = EMAIL_TEXT[lang].inactivity;
  const footer = EMAIL_TEXT[lang].footer;
  const courseUrl = siteUrlFor(cfg.siteUrl, 'appCourse', lang, r.course_slug);
  const unsubUrl = siteUrlFor(cfg.siteUrl, 'unsubscribe', lang) + '?token=' + r.unsubscribe_token;
  const headline = r.never_started ? t.headingNew : t.headingContinue;
  const bodyText = fill(r.never_started ? t.bodyNew : t.bodyContinue, { title: escapeHtml(r.course_title) });
  const ctaLabel = r.never_started ? t.buttonNew : t.buttonContinue;

  const html = `<!DOCTYPE html>
<html lang="${lang}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eaf6f0;font-family:Georgia,serif">
  <div style="max-width:600px;margin:40px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">

    <!-- Header -->
    <div style="background:linear-gradient(135deg,#274932,#497959);padding:32px 40px;text-align:center">
      <p style="margin:0;color:#b8d9c3;font-size:13px;letter-spacing:.08em;text-transform:uppercase">${cfg.senderName}</p>
      <h1 style="margin:8px 0 0;color:#d4f7e3;font-size:22px;font-weight:normal;letter-spacing:.02em">${headline}</h1>
    </div>

    <!-- Body -->
    <div style="padding:40px 40px 32px">
      <p style="margin:0 0 20px 0;font-size:15px;line-height:1.7;color:#374151">
        ${bodyText}
      </p>

      <!-- CTA button -->
      <div style="text-align:center;margin:32px 0">
        <a href="${courseUrl}"
           style="display:inline-block;background:#4a7959;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-size:15px;font-weight:bold;letter-spacing:.02em">
          ${ctaLabel} →
        </a>
      </div>

      <!-- Tips-ruta -->
      <div style="background:#d9e8e1;border-left:3px solid #558264;border-radius:0 8px 8px 0;padding:20px 24px;margin-bottom:24px">
        <p style="margin:0 0 8px 0;font-size:14px;font-weight:bold;color:#274932">${t.tipHeading}</p>
        <p style="margin:0;font-size:14px;line-height:1.7;color:#374151">
          ${t.tip}
        </p>
      </div>

      <p style="margin:0;font-size:15px;color:#374151">
        ${t.signoff}<br>
        <strong>${cfg.senderName}</strong>
      </p>
    </div>

    <!-- Footer -->
    <div style="padding:20px 40px 32px;border-top:1px solid #c8ddd2;font-size:12px;color:#6b7280;line-height:1.8">
      <p style="margin:0 0 4px 0"><strong>${cfg.senderName}</strong> | <a href="${cfg.siteUrl}" style="color:#6b7280">${cfg.siteDomain}</a></p>
      <p style="margin:0 0 4px 0">
        <a href="${unsubUrl}" style="color:#6b7280">${footer.unsubscribeCourse}</a> ·
        <a href="${siteUrlFor(cfg.siteUrl, 'appProfile', lang)}" style="color:#6b7280">${footer.manage}</a>
      </p>
      <p style="margin:0">© ${new Date().getFullYear()} ${cfg.senderName} · ${cfg.contactEmail}</p>
    </div>

  </div>
</body>
</html>`;
  return { subject: fill(t.subject, { heading: headline, title: r.course_title }), html };
}

// ── A course has been paid for (stripe-webhook) ───────────────────────────────

export interface CoursePurchase {
  course: { title: string; slug: string; language: string | null; coaching_cal_url: string | null };
  /** The buyer's full name; the first name is used. */
  name: string | null | undefined;
  /** Course + coaching. */
  isBundle: boolean;
  unsubUrl: string;
}

export function buildCoursePurchaseEmail({ course, name, isBundle, unsubUrl }: CoursePurchase, cfg: Site): CourseMail {
  const lang = emailLang(course.language);
  const t = EMAIL_TEXT[lang].coursePurchase;
  const footer = EMAIL_TEXT[lang].footer;
  const courseUrl = siteUrlFor(cfg.siteUrl, 'appCourse', lang, course.slug);
  const intro = fill(isBundle ? t.introBundle : t.intro, {
    name: escapeHtml(name?.split(' ')[0] || t.fallbackName), title: escapeHtml(course.title),
  });

  const coachingSection = (isBundle && course.coaching_cal_url)
    ? `
      <div style="background:#d9e8e1;border-left:3px solid #558264;border-radius:0 8px 8px 0;padding:20px 24px;margin-bottom:24px">
        <p style="margin:0 0 8px 0;font-size:14px;font-weight:bold;color:#274932">📅 ${t.coachingHeading}</p>
        <p style="margin:0 0 12px 0;font-size:14px;line-height:1.7;color:#374151">
          ${fill(t.coachingIntro, { sender: cfg.senderName })}
        </p>
        <a href="${escapeHtml(course.coaching_cal_url)}"
           style="display:inline-block;background:#274932;color:#ffffff;text-decoration:none;padding:10px 24px;border-radius:6px;font-size:14px;font-weight:bold">
          ${t.coachingButton} →
        </a>
      </div>`
    : '';

  const html = `<!DOCTYPE html>
  <html lang="${lang}">
  <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;padding:0;background:#eaf6f0;font-family:Georgia,serif">
    <div style="max-width:600px;margin:40px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
      <div style="background:linear-gradient(135deg,#274932,#497959);padding:32px 40px;text-align:center">
        <p style="margin:0;color:#b8d9c3;font-size:13px;letter-spacing:.08em;text-transform:uppercase">${cfg.senderName}</p>
        <h1 style="margin:8px 0 0;color:#d4f7e3;font-size:22px;font-weight:normal;letter-spacing:.02em">
          ${isBundle ? t.headingBundle : t.heading}
        </h1>
      </div>
      <div style="padding:40px 40px 32px">
        <p style="margin:0 0 20px 0;font-size:15px;line-height:1.7;color:#374151">
          ${intro}
        </p>
        <div style="text-align:center;margin:32px 0">
          <a href="${courseUrl}"
             style="display:inline-block;background:#4a7959;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-size:15px;font-weight:bold;letter-spacing:.02em">
            ${t.button} →
          </a>
        </div>
        ${coachingSection}
        <p style="margin:0;font-size:15px;color:#374151">
          ${t.signoff}<br>
          <strong>${cfg.senderName}</strong>
        </p>
      </div>
      <div style="padding:20px 40px 32px;border-top:1px solid #c8ddd2;font-size:12px;color:#6b7280;line-height:1.8">
        <p style="margin:0 0 4px 0">
          <strong>${cfg.senderName}</strong> |
          <a href="${cfg.siteUrl}" style="color:#6b7280">${cfg.siteDomain}</a>
        </p>
        <p style="margin:0 0 4px 0">
          <a href="${unsubUrl}" style="color:#6b7280">${footer.unsubscribeCourse}</a> ·
          <a href="${siteUrlFor(cfg.siteUrl, 'appProfile', lang)}" style="color:#6b7280">${footer.manage}</a>
        </p>
        <p style="margin:0">© ${new Date().getFullYear()} ${cfg.senderName} · ${cfg.contactEmail}</p>
      </div>
    </div>
  </body>
  </html>`;
  return { subject: fill(isBundle ? t.subjectBundle : t.subject, { title: course.title }), html };
}
