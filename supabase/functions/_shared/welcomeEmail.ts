/**
 * The welcome mail for a course. Shared by send-welcome-email (the participant registered themselves)
 * and enroll-participants (admin or instructor added the participant).
 *
 * - `variant: 'signup'` = "Thank you for registering …" (text unchanged from before).
 * - `variant: 'added'`  = "You have been given a place in …". If the participant has no password yet
 *   (new account via invitation) the button goes to `setPasswordUrl` instead of the course.
 *
 * All text from the database (course, cohort and person names) is escaped. The subject line is plain text.
 */
import type { SiteConfig } from './config.ts';
import { EMAIL_TEXT, emailLang, fill } from './emailI18n.ts';
import { escapeHtml } from './escapeHtml.ts';
import { welcomeTimingSentence, type WelcomeCohort } from './welcomeCohort.ts';
import { siteUrlFor } from './sitePaths.ts';

export interface WelcomeEmailInput {
  cfg: Pick<SiteConfig, 'siteUrl' | 'siteDomain' | 'senderName' | 'contactEmail'>;
  course: { title: string; slug: string; description: string | null; language: string | null };
  /** The participant's name (the first name is used), or null. */
  name: string | null;
  unsubscribeToken: string | null;
  cohort: WelcomeCohort | null;
  variant: 'signup' | 'added';
  /** Only for new accounts: link where the participant sets their password. */
  setPasswordUrl?: string | null;
  /** Some module has drip (available_after_days/available_from). Controls the text about stepwise opening. */
  stepwise?: boolean;
  /** For tests. */
  now?: Date;
}

export interface WelcomeEmail {
  subject: string;
  html: string;
  unsubUrl: string;
}

export function buildWelcomeEmail(input: WelcomeEmailInput): WelcomeEmail {
  const { cfg, course, cohort, variant, setPasswordUrl } = input;
  const lang = emailLang(course.language);
  const t = EMAIL_TEXT[lang].welcome;
  const footer = EMAIL_TEXT[lang].footer;
  const userName = input.name?.trim().split(' ')[0] || t.fallbackName;
  const courseUrl = siteUrlFor(cfg.siteUrl, 'appCourse', lang, course.slug);
  const unsubUrl = siteUrlFor(cfg.siteUrl, 'unsubscribe', lang) + '?token=' + encodeURIComponent(input.unsubscribeToken ?? '') + '&category=kursinfo';
  const title = escapeHtml(course.title);

  const stepwise = input.stepwise ?? false;
  const timing = welcomeTimingSentence(cohort, lang, stepwise, input.now);
  const descSection = course.description
    ? `<p style="margin:0 0 16px 0;color:#4b5563;font-size:15px;line-height:1.7">${escapeHtml(course.description.slice(0, 200))}${course.description.length > 200 ? '…' : ''}</p>`
    : '';

  const intro = `${fill(variant === 'signup' ? t.introSignup : t.introAdded, { title })} ${timing}`;

  const passwordSection = setPasswordUrl
    ? `<p style="margin:0 0 16px 0;font-size:15px;line-height:1.7;color:#374151">${t.password}</p>`
    : '';
  const ctaUrl = setPasswordUrl || courseUrl;
  const ctaLabel = setPasswordUrl ? t.choosePassword : t.goToCourse;
  const nextSteps = [
    stepwise ? t.nextStepwise : '',
    t.nextLessons,
    t.nextGoal,
    fill(t.nextQuestions, { mailLink: `<a href="mailto:${cfg.contactEmail}" style="color:#558264">${cfg.contactEmail}</a>` }),
  ].filter(Boolean);

  const html = `
<!DOCTYPE html>
<html lang="${lang}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eaf6f0;font-family:Georgia,serif">
  <div style="max-width:600px;margin:40px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">

    <!-- Header -->
    <div style="background:linear-gradient(135deg,#274932,#497959);padding:32px 40px;text-align:center">
      <p style="margin:0;color:#b8d9c3;font-size:13px;letter-spacing:.08em;text-transform:uppercase">${cfg.senderName}</p>
      <h1 style="margin:8px 0 0;color:#d4f7e3;font-size:22px;font-weight:normal;letter-spacing:.02em">${t.heading}</h1>
    </div>

    <!-- Body -->
    <div style="padding:40px 40px 32px">
      <p style="margin:0 0 20px 0;font-size:16px;color:#052e13">${fill(t.hi, { name: escapeHtml(userName) })}</p>

      <p style="margin:0 0 16px 0;font-size:15px;line-height:1.7;color:#374151">
        ${intro}
      </p>

      ${passwordSection}
      ${descSection}

      <!-- CTA button -->
      <div style="text-align:center;margin:32px 0">
        <a href="${escapeHtml(ctaUrl)}"
           style="display:inline-block;background:#4a7959;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-size:15px;font-weight:bold;letter-spacing:.02em">
          ${ctaLabel} →
        </a>
      </div>

      <!-- What happens next -->
      <div style="background:#d9e8e1;border-left:3px solid #558264;border-radius:0 8px 8px 0;padding:20px 24px;margin-bottom:24px">
        <p style="margin:0 0 10px 0;font-size:14px;font-weight:bold;color:#274932">${t.nextHeading}</p>
        <ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.8;color:#374151">
          ${nextSteps.map((li) => `<li>${li}</li>`).join('\n          ')}
        </ul>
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

  const subject = fill(t.subject, { title: course.title });
  return { subject, html, unsubUrl };
}
