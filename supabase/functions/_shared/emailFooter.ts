import { EMAIL_TEXT, emailLang, type EmailLang } from './emailI18n.ts';
import { siteUrlFor } from './sitePaths.ts';
/**
 * Mail footer for sends (send-email, send-participant-email): sender, unsubscribe from
 * the mail type (not for `kursinfo`, which always goes out) and a link to the email settings.
 * Sender name and contact address come from the site settings and are not escaped here
 * (same as before in send-email).
 */
export function unsubscribeUrl(siteUrl: string, token: string, category: string, lang: EmailLang = emailLang(null)): string {
  return siteUrlFor(siteUrl, 'unsubscribe', lang) + '?token=' + encodeURIComponent(token) + '&category=' + encodeURIComponent(category);
}

export function buildFooter(token: string, category: string, senderName: string, siteUrl: string, siteDomain: string, contactEmail: string, lang: EmailLang): string {
  const t = EMAIL_TEXT[lang].footer;
  const canUnsub = category !== 'kursinfo';
  const unsubUrl = unsubscribeUrl(siteUrl, token, category, lang);

  return `<div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.8">
    <p style="margin:0 0 4px 0"><strong>${senderName}</strong> | <a href="${siteUrl}" style="color:#6b7280">${siteDomain}</a></p>
    <p style="margin:0 0 4px 0">
      ${canUnsub ? '<a href="' + unsubUrl + '" style="color:#6b7280">' + t.unsubscribeType + '</a> · ' : ''}
      <a href="${siteUrlFor(siteUrl, 'appProfile', lang)}" style="color:#6b7280">${t.manageAll}</a>
    </p>
    <p style="margin:0">© ${new Date().getFullYear()} ${senderName} · ${contactEmail}</p>
  </div>`;
}
