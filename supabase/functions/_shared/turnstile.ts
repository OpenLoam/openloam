// Server check of Cloudflare Turnstile for public forms without login.
// Supabase Auth checks CAPTCHA itself on registration/login; this is for edge
// functions called with the anon key (e.g. claim-campaign-freebie).
//
// Secret: TURNSTILE_SECRET_KEY (the same secret key as under Authentication → Bot and Abuse
// Protection). If it is missing the check is skipped (integrations without a key must never crash),
// and the form shows no CAPTCHA without VITE_TURNSTILE_SITE_KEY. If it exists a valid token is required.

export type TurnstileResult = 'ok' | 'skipped' | 'failed';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export async function verifyTurnstile(token: unknown, remoteIp: string | null): Promise<TurnstileResult> {
  const secret = Deno.env.get('TURNSTILE_SECRET_KEY') ?? '';
  if (!secret) return 'skipped';
  if (typeof token !== 'string' || !token || token.length > 2048) return 'failed';
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  if (remoteIp) form.append('remoteip', remoteIp);
  try {
    const res = await fetch(VERIFY_URL, { method: 'POST', body: form });
    if (!res.ok) {
      console.error('[turnstile] siteverify svarade', res.status);
      return 'failed';
    }
    const body = await res.json() as { success?: boolean; 'error-codes'?: string[] };
    if (!body.success) console.error('[turnstile] token nekad:', body['error-codes'] ?? []);
    return body.success ? 'ok' : 'failed';
  } catch (err) {
    console.error('[turnstile] could not reach siteverify:', err);
    return 'failed';
  }
}

/** The client's IP according to the platform's proxy (the first address in x-forwarded-for), otherwise null. */
export function clientIp(req: Request): string | null {
  const cf = req.headers.get('cf-connecting-ip');
  if (cf) return cf.trim();
  const xff = req.headers.get('x-forwarded-for');
  const first = xff?.split(',')[0]?.trim();
  return first || null;
}
