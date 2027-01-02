/**
 * reset-two-step-login: an admin removes the authenticators of somebody who has lost theirs.
 *
 * The RPC `reset_two_step_login` (service_role only) removes them, logs the person out and writes the log.
 * Then the person is told by email, always: if they did not ask for it, somebody else may have. A mail that
 * cannot be sent never undoes the reset, but the admin is told. Nobody resets their own: that is done in the
 * profile, with a code.
 *
 * All I/O is injected (`Deps`) so that the logic can be tested without a network.
 */
import type { AuthzResult } from '../_shared/authz.ts';
import { EMAIL_TEXT, fill, type EmailLang } from '../_shared/emailI18n.ts';
import { escapeHtml } from '../_shared/escapeHtml.ts';
import { siteUrlFor } from '../_shared/sitePaths.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MailSite { from: string; siteUrl: string; siteName: string; contactEmail: string }
export interface Person { email: string; name: string | null; lang: EmailLang }

export interface Deps {
  authorize(): Promise<AuthzResult>;
  /** The number of authenticators removed. Throws on a database error. */
  reset(userId: string, by: string): Promise<number>;
  person(userId: string): Promise<Person | null>;
  site(): Promise<MailSite>;
  sendMail(msg: { from: string; to: string; subject: string; html: string }): Promise<{ ok: boolean }>;
}

export interface HandlerResult { status: number; body: Record<string, unknown> }

export function buildResetEmail(person: Person, site: MailSite): { subject: string; html: string } {
  const t = EMAIL_TEXT[person.lang].twoStepReset;
  const name = escapeHtml(site.siteName);
  const contact = escapeHtml(site.contactEmail);
  const p = (text: string) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#374151">${text}</p>`;
  const html = `<!DOCTYPE html>
<html lang="${person.lang}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#ffffff;font-family:Georgia,serif">
  <div style="max-width:560px;margin:0 auto">
    <h1 style="margin:0 0 20px;font-size:20px;color:#111827">${t.heading}</h1>
    ${p(person.name ? fill(t.hi, { name: escapeHtml(person.name) }) : t.hiNoName)}
    ${p(fill(t.what, { site: name }))}
    ${p(t.next)}
    ${p(`<a href="${escapeHtml(siteUrlFor(site.siteUrl, 'appProfile', person.lang))}" style="color:#274932">${t.link}</a>`)}
    ${p(`<strong>${t.notYou}</strong>${contact ? ` ${fill(t.contact, { mailLink: `<a href="mailto:${contact}" style="color:#274932">${contact}</a>` })}` : ''}`)}
  </div>
</body>
</html>`;
  return { subject: fill(t.subject, { site: site.siteName }), html };
}

export async function handleReset(body: unknown, deps: Deps): Promise<HandlerResult> {
  const auth = await deps.authorize();
  if (!auth.ok) {
    return auth.reason === 'forbidden'
      ? { status: 403, body: { error: 'forbidden' } }
      : { status: 401, body: { error: 'unauthorized' } };
  }
  const userId = (body as { userId?: unknown } | null)?.userId;
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) return { status: 400, body: { error: 'bad_request' } };
  if (userId.toLowerCase() === auth.userId.toLowerCase()) return { status: 400, body: { error: 'two_step_own_reset' } };

  // Read before the reset, so that nothing is removed for an account nobody can be told about by mistake.
  const person = await deps.person(userId);
  if (!person) return { status: 404, body: { error: 'two_step_nothing' } };
  if (await deps.reset(userId, auth.userId) === 0) return { status: 409, body: { error: 'two_step_nothing' } };

  let mailed = false;
  try {
    const site = await deps.site();
    mailed = (await deps.sendMail({ from: site.from, to: person.email, ...buildResetEmail(person, site) })).ok;
  } catch (e) {
    console.error('[reset-two-step-login] could not send the email:', e);
  }
  return { status: 200, body: { reset: true, mailed } };
}
