import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { emailLang, type EmailLang } from './emailI18n.ts';
import { siteUrlFor } from './sitePaths.ts';

export interface SiteConfig {
  siteUrl:        string;
  siteDomain:     string;
  siteName:       string;
  ownerName:      string;
  /** Seller details for receipts; empty strings when not set in admin_settings. */
  ownerAddress:   string;
  ownerOrgNr:     string;
  ownerVatNr:     string;
  logoUrl:        string;
  bookingUrl:     string;
  senderEmail:    string;
  senderName:     string;
  contactEmail:   string;
  discordBotName: string;
  discordInviteUrl: string; // empty = no invitation button in mail
  discordVoiceUrl:  string; // fallback link when an event has no location_url
  from:           string; // "Name <email>"
  /** The site's default language for mail (admin_settings.default_language, otherwise 'sv' if installed, otherwise 'en'). */
  defaultLanguage: EmailLang;
}

/**
 * Fetches site configuration from the admin_settings table.
 * Falls back to env vars for backwards compatibility.
 * Called once per edge function invocation.
 */
export async function getSiteConfig(): Promise<SiteConfig> {
  const supabaseUrl     = Deno.env.get('SUPABASE_URL')              ?? '';
  const serviceRoleKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { data } = await supabase
    .from('admin_settings')
    .select('key, value')
    .in('key', [
      'site_url', 'site_name', 'owner_name', 'owner_address', 'owner_org_nr', 'owner_vat_nr', 'logo_url', 'booking_url',
      'sender_email', 'sender_name', 'contact_email', 'discord_bot_name', 'default_language',
    ]);

  const map: Record<string, string> = {};
  for (const row of data ?? []) map[row.key] = row.value;

  const siteUrl       = map['site_url']        || Deno.env.get('SITE_URL')          || '';
  if (!siteUrl) {
    throw new Error(
      'SITE_URL saknas: sätt admin_settings.site_url (Admin → Inställningar) eller ' +
      'edge function-secreten SITE_URL (https://din-domän).',
    );
  }
  const siteName      = map['site_name']       || Deno.env.get('SITE_NAME')         || 'My Platform';
  const ownerName     = map['owner_name']      || Deno.env.get('OWNER_NAME')        || 'Site Admin';
  const logoUrl       = map['logo_url']        || Deno.env.get('LOGO_URL')          || '';
  const bookingUrl    = map['booking_url']     || Deno.env.get('BOOKING_URL')       || '';
  const senderEmail   = map['sender_email']    || Deno.env.get('FROM_EMAIL')        || '';
  const senderName    = map['sender_name']     || Deno.env.get('SENDER_NAME')       || ownerName;
  const contactEmail  = map['contact_email']   || Deno.env.get('CONTACT_EMAIL')     || senderEmail;
  const discordBotName= map['discord_bot_name']|| Deno.env.get('DISCORD_BOT_NAME')  || 'community-bot';
  const discordInviteUrl = Deno.env.get('DISCORD_INVITE_URL') || '';
  const defaultLanguage = emailLang((map['default_language'] ?? '').replace(/"/g, '').trim());
  const discordVoiceUrl  = Deno.env.get('DISCORD_VOICE_URL')  || siteUrlFor(siteUrl, 'community', defaultLanguage);
  const siteDomain    = siteUrl.replace(/^https?:\/\//, '');

  return {
    siteUrl,
    siteDomain,
    siteName,
    ownerName,
    ownerAddress: (map['owner_address'] ?? '').trim(),
    ownerOrgNr:   (map['owner_org_nr']  ?? '').trim(),
    ownerVatNr:   (map['owner_vat_nr']  ?? '').trim(),
    logoUrl,
    bookingUrl,
    senderEmail,
    senderName,
    contactEmail,
    discordBotName,
    discordInviteUrl,
    discordVoiceUrl,
    // Empty when the sender is missing — sendMail/sendBatch then give a clear error (see _shared/mail.ts).
    defaultLanguage,
    from: senderEmail ? senderName + ' <' + senderEmail + '>' : '',
  };
}
