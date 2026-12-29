import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { siteConfig } from '@/config/site';
import { MAIL_PROVIDER_KEY, parseMailProvider, type MailProviderId } from '@/lib/mailProvider';
import { parseSiteTexts, SITE_TRANSLATIONS_KEY, type SiteTexts } from '@/lib/siteName';
import { parseMenuButtonLabels, type MenuButtonLabels } from '@/lib/menuButton';

export type SiteSettings = {
  siteName:       string;
  siteTagline:    string;
  /** Name and tagline per language. Show them with `useSiteName`. */
  siteTexts:      SiteTexts;
  siteUrl:        string;
  siteDomain:     string;
  contactEmail:   string;
  senderEmail:    string;
  senderName:     string;
  ownerName:      string;
  /** Owner name as actually configured (admin setting, else VITE_OWNER_NAME); empty when only the placeholder default applies. */
  ownerNameRaw:   string;
  /** True once the settings have been fetched successfully. */
  isLoaded:       boolean;
  /** Also true after an error or while offline, so that nobody waits for ever. */
  isSettled:      boolean;
  /** The last read failed. It still counts as loaded, with the defaults, as it always has. */
  readFailed:     boolean;
  ownerPhone:     string;
  ownerOrgNr:     string;
  ownerAddress:   string;
  /** VAT registration number (optional, public). */
  ownerVatNr:     string;
  logoUrl:        string;
  faviconUrl:     string;
  ogImageUrl:     string;
  bookingUrl:     string;
  discordBotName: string;
  /** Discord Server ID: Settings first, otherwise VITE_DISCORD_GUILD_ID. Empty = not configured. */
  discordGuildId: string;
  navCtaEnabled:  boolean;
  /** Text per language; empty ⇒ the standard text. */
  navCtaLabels:   MenuButtonLabels;
  navCtaHref:     string;
  /** The site is connected to a Stripe Connect platform (a public flag that stripe-connect writes). */
  stripePlatformConnected: boolean;
  /** The email service in use (a public signal; the edge secret MAIL_PROVIDER decides). */
  mailProvider:   MailProviderId;
  social: {
    instagram: string;
    facebook:  string;
    linkedin:  string;
  };
};

/** Marks a failed read in the map; not a key in `admin_settings`. */
const READ_FAILED = '__read_failed';

async function fetchSiteSettings(): Promise<Record<string, string>> {
  const { data, error } = await supabase
    .from('admin_settings')
    .select('key, value')
    .in('key', [
      'site_name', 'site_name_en', 'site_tagline', 'site_tagline_en', SITE_TRANSLATIONS_KEY,
      'site_url', 'contact_email', 'sender_email', 'sender_name',
      'owner_name', 'owner_phone', 'owner_org_nr', 'owner_address', 'owner_vat_nr',
      'logo_url', 'favicon_url', 'og_image_url', 'booking_url', 'discord_bot_name', 'discord_guild_id',
      'nav_cta_enabled', 'nav_cta_label', 'nav_cta_labels', 'nav_cta_href',
      'social_instagram', 'social_facebook', 'social_linkedin',
      'stripe_platform_connected', MAIL_PROVIDER_KEY,
    ]);
  const map: Record<string, string> = error ? { [READ_FAILED]: '1' } : {};
  (data ?? []).forEach(r => { map[r.key] = r.value; });
  return map;
}

export function useSiteSettings(): SiteSettings {
  const { data, isSuccess, isError, isPaused } = useQuery({
    queryKey: ['site-settings'],
    queryFn: fetchSiteSettings,
    staleTime: 30 * 60 * 1000,
  });

  // Without a trailing slash: paths are appended to it (canonical links, sitemap).
  const siteUrl = (data?.['site_url'] || siteConfig.url).trim().replace(/\/+$/, '');

  return {
    siteName:       data?.['site_name']        || siteConfig.name,
    siteTagline:    data?.['site_tagline']     || siteConfig.tagline,
    siteTexts:      parseSiteTexts(data),
    siteUrl,
    siteDomain:     siteUrl.replace(/^https?:\/\//, ''),
    contactEmail:   data?.['contact_email']    || siteConfig.contactEmail,
    senderEmail:    data?.['sender_email']     || '',
    senderName:     data?.['sender_name']      || siteConfig.owner.name,
    ownerName:      data?.['owner_name']       || siteConfig.owner.name,
    ownerNameRaw:   data?.['owner_name']       || siteConfig.owner.nameRaw,
    isLoaded:       isSuccess,
    isSettled:      isSuccess || isError || isPaused,
    readFailed:     data?.[READ_FAILED] === '1',
    ownerPhone:     data?.['owner_phone']      || siteConfig.owner.phone,
    ownerOrgNr:     data?.['owner_org_nr']     || siteConfig.owner.orgNr,
    ownerAddress:   data?.['owner_address']    || siteConfig.owner.address,
    ownerVatNr:     data?.['owner_vat_nr']     || '',
    logoUrl:        data?.['logo_url']         || siteConfig.logoUrl,
    faviconUrl:     data?.['favicon_url']      || '',
    ogImageUrl:     data?.['og_image_url']     || siteConfig.ogImageUrl,
    bookingUrl:     data?.['booking_url']      || siteConfig.bookingUrl,
    discordBotName: data?.['discord_bot_name'] || siteConfig.discordBotName,
    discordGuildId: siteConfig.discord.guildId || data?.['discord_guild_id'] || '', // env first, like edge functions
    navCtaEnabled:  data?.['nav_cta_enabled'] !== 'false',
    navCtaLabels:   parseMenuButtonLabels(data?.['nav_cta_labels'], data?.['nav_cta_label']),
    navCtaHref:     data?.['nav_cta_href']     || '', // empty ⇒ the menu CTA goes to the contact page in the visitor's language
    stripePlatformConnected: data?.['stripe_platform_connected'] === 'true',
    mailProvider:   parseMailProvider(data?.[MAIL_PROVIDER_KEY]),
    social: {
      instagram: data?.['social_instagram'] || siteConfig.social.instagram,
      facebook:  data?.['social_facebook']  || siteConfig.social.facebook,
      linkedin:  data?.['social_linkedin']  || siteConfig.social.linkedin,
    },
  };
}
