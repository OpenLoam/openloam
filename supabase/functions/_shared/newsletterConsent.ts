// Double opt-in for leads. The newsletter checkbox only creates a pending request; the
// consent (`campaign_leads.subscribed_to_newsletter = true`) applies once the person has clicked
// the confirmation link. send-email and send-campaign-email read `subscribed_to_newsletter`, so a
// pending request never counts as consent there.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

/** How long a confirmation link stays valid. */
export const CONFIRM_TTL_DAYS = 14;

/** Cryptographically random, URL-safe token (32 bytes). Only its hash is stored. */
export function generateConfirmToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashConfirmToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Tokens we generate are 43 url-safe characters; anything else is rejected before the lookup. */
export function isPlausibleToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function confirmUrl(siteUrl: string, token: string): string {
  return siteUrl.replace(/\/+$/, '') + '/bekrafta-prenumeration?token=' + encodeURIComponent(token);
}

/**
 * Stores a pending request on the lead and returns the plain token for the email, or null when no
 * mail with a link should be sent: the consent already applies, a still valid request exists (its
 * earlier link keeps working; the plain token cannot be recovered from the hash), or the write
 * failed. A consent that already applies is never touched. A new request clears an earlier
 * confirmation timestamp (confirm, unsubscribe, request again).
 */
export async function startNewsletterConfirmation(
  supabase: SupabaseClient,
  leadId: string,
  now = new Date(),
): Promise<string | null> {
  const { data: lead, error: readErr } = await supabase
    .from('campaign_leads')
    .select('id, subscribed_to_newsletter, newsletter_confirm_token_hash, newsletter_confirm_expires_at')
    .eq('id', leadId)
    .maybeSingle();
  if (readErr || !lead) {
    if (readErr) console.error('[newsletter-consent] could not read the lead:', readErr);
    return null;
  }
  if (lead.subscribed_to_newsletter) return null;
  const expires = lead.newsletter_confirm_expires_at ? Date.parse(lead.newsletter_confirm_expires_at) : NaN;
  if (lead.newsletter_confirm_token_hash && Number.isFinite(expires) && expires > now.getTime()) return null;

  const token = generateConfirmToken();
  const { data, error } = await supabase
    .from('campaign_leads')
    .update({
      newsletter_requested_at: now.toISOString(),
      newsletter_confirmed_at: null,
      newsletter_confirm_token_hash: await hashConfirmToken(token),
      newsletter_confirm_expires_at: new Date(now.getTime() + CONFIRM_TTL_DAYS * 86_400_000).toISOString(),
    })
    .eq('id', leadId)
    .eq('subscribed_to_newsletter', false)
    .select('id');
  if (error) {
    console.error('[newsletter-consent] could not store the request:', error);
    return null;
  }
  return Array.isArray(data) && data.length > 0 ? token : null;
}

/** An account with the address gets the same opt-in as the consent used to give at once. */
export async function grantAccountConsent(supabase: SupabaseClient, userId: string, now = new Date()): Promise<boolean> {
  const at = now.toISOString();
  const { error } = await supabase.from('email_preferences').upsert(
    [
      { user_id: userId, category: 'nyheter', opted_in: true, updated_at: at },
      { user_id: userId, category: 'marknadsforing', opted_in: true, updated_at: at },
    ],
    { onConflict: 'user_id,category' },
  );
  if (error) console.error('[newsletter-consent] account consent could not be saved:', error);
  return !error;
}

export type ConfirmResult =
  | { status: 'confirmed' }
  | { status: 'already_confirmed' }
  | { status: 'invalid' }
  | { status: 'expired' }
  | { status: 'error' };

/**
 * Confirms by token. Idempotent: a second click changes nothing, and unsubscribing clears the token
 * so an old link cannot switch a withdrawn consent back on. The lead row is updated only while no
 * consent applies, so two simultaneous clicks cannot both succeed.
 */
export async function confirmNewsletter(supabase: SupabaseClient, token: unknown, now = new Date()): Promise<ConfirmResult> {
  if (!isPlausibleToken(token)) return { status: 'invalid' };
  const hash = await hashConfirmToken(token);
  const { data: lead, error } = await supabase
    .from('campaign_leads')
    .select('id, email, user_id, subscribed_to_newsletter, newsletter_confirm_expires_at')
    .eq('newsletter_confirm_token_hash', hash)
    .maybeSingle();
  if (error) {
    console.error('[newsletter-consent] lookup failed:', error);
    return { status: 'error' };
  }
  if (!lead) return { status: 'invalid' };
  // Only a consent that applies counts as confirmed (a withdrawn one has its token cleared).
  if (lead.subscribed_to_newsletter) return { status: 'already_confirmed' };
  const expires = lead.newsletter_confirm_expires_at ? Date.parse(lead.newsletter_confirm_expires_at) : NaN;
  if (!Number.isFinite(expires) || expires < now.getTime()) return { status: 'expired' };

  const { data: updated, error: updErr } = await supabase
    .from('campaign_leads')
    .update({ subscribed_to_newsletter: true, newsletter_confirmed_at: now.toISOString() })
    .eq('id', lead.id)
    .eq('subscribed_to_newsletter', false)
    .select('id');
  if (updErr) {
    console.error('[newsletter-consent] confirmation failed:', updErr);
    return { status: 'error' };
  }
  if (!Array.isArray(updated) || updated.length === 0) return { status: 'already_confirmed' };

  // The account may have been created after the lead was saved, so look it up by address as well.
  let userId: string | null = lead.user_id ?? null;
  if (!userId && lead.email) {
    const { data: profile } = await supabase.from('profiles').select('id').eq('email', lead.email).maybeSingle();
    userId = profile?.id ?? null;
  }
  if (userId) await grantAccountConsent(supabase, userId, now);
  return { status: 'confirmed' };
}
