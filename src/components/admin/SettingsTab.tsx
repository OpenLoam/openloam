import { useState, useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useLanguages } from '@/hooks/useLanguages';
import { baseLanguage, localized, readText, writeText } from '@/lib/contentTranslations';
import { languageName } from '@/lib/languages';
import { parseSiteTexts, siteTextValues, type SiteTexts } from '@/lib/siteName';
import { fetchPrivateSettings, PRIVATE_SETTINGS_KEY, saveAdminSettings } from '@/lib/privateSettings';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { siteConfig } from '@/config/site';
import { useTranslation } from 'react-i18next';
import { ModuleSettings } from '@/components/admin/ModuleSettings';
import { BusinessInfoWarning } from '@/components/admin/BusinessInfoWarning';
import { TeamModeSettings } from '@/components/admin/TeamModeSettings';
import { TwoStepSettings } from '@/components/admin/TwoStepSettings';
import { PurchaseRetentionSettings } from '@/components/admin/PurchaseRetentionSettings';
import { RetentionSettings } from '@/components/admin/RetentionSettings';
import { DefaultLanguageSettings } from '@/components/admin/DefaultLanguageSettings';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Check, ChevronRight, Loader2, Palette } from 'lucide-react';

const CARD = 'bg-card border border-border rounded-xl card-shadow p-6';

/**
 * Admin → Settings, five cards: site and company, notifications, modules with team mode, two-step login, and old data.
 * Connections to other services are under Connections, logo and images under Design, certificates under Courses,
 * tax and Stripe under Payments, the instructor fee under Fees.
 */
export function SettingsTab({ onGoToDesign }: { onGoToDesign: () => void }) {
  const { t } = useTranslation('admin');
  return (
    <div className="max-w-lg space-y-6">
      <GeneralSettings onGoToDesign={onGoToDesign} />
      <ModuleSettings><TeamModeSettings /></ModuleSettings>
      <TwoStepSettings />
      <div className={`${CARD} space-y-6`}>
        <div>
          <h3 className="font-semibold text-foreground mb-0.5">{t('settings.oldData.title')}</h3>
          <p className="text-sm text-muted-foreground">{t('settings.oldData.intro')}</p>
        </div>
        <RetentionSettings />
        <div className="border-t border-border pt-6"><PurchaseRetentionSettings /></div>
      </div>
    </div>
  );
}

function GeneralSettings({ onGoToDesign }: { onGoToDesign: () => void }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [notifySaving, setNotifySaving] = useState(false);
  const [notifySaved,  setNotifySaved]  = useState(false);
  const [brandSaving,  setBrandSaving]  = useState(false);
  const [brandSaved,   setBrandSaved]   = useState(false);

  const { data: openSettings, isLoading: openLoading } = useQuery({
    queryKey: ['admin-settings'],
    queryFn: async () => {
      const { data } = await supabase.from('admin_settings').select('key, value');
      const map: Record<string, string> = {};
      (data ?? []).forEach(r => { map[r.key] = r.value; });
      return map;
    },
  });
  const { data: privateSettings, isLoading: privateLoading, isError: privateFailed } = useQuery({
    queryKey: PRIVATE_SETTINGS_KEY, queryFn: fetchPrivateSettings,
  });
  const isLoading = openLoading || privateLoading;
  const settings = useMemo(
    () => (openSettings && !privateLoading ? { ...openSettings, ...privateSettings } : undefined),
    [openSettings, privateSettings, privateLoading],
  );

  // ── Notification settings ──
  const [localEmail,            setLocalEmail]            = useState('');
  const [notifyNewUsers,        setNotifyNewUsers]        = useState(true);
  const [notifyNewEnrollments,  setNotifyNewEnrollments]  = useState(true);
  const [notifyNewReviews,      setNotifyNewReviews]      = useState(true);
  const [notifyNewReflections,  setNotifyNewReflections]  = useState(true);
  const [notifyNewBookings,     setNotifyNewBookings]     = useState(true);
  const [notifyNewEventSignups, setNotifyNewEventSignups] = useState(true);
  const [notifyDiscordComments, setNotifyDiscordComments] = useState(false);

  // ── Discord admin notifications ──
  const [discordAdminChannelId,       setDiscordAdminChannelId]       = useState('');
  const [discordNotifyNewUsers,       setDiscordNotifyNewUsers]       = useState(false);
  const [discordNotifyNewEnrollments, setDiscordNotifyNewEnrollments] = useState(false);
  const [discordNotifyNewReviews,     setDiscordNotifyNewReviews]     = useState(false);
  const [discordNotifyNewReflections, setDiscordNotifyNewReflections] = useState(false);
  const [discordNotifyNewBookings,    setDiscordNotifyNewBookings]    = useState(false);
  const [discordNotifyNewEventSignups,setDiscordNotifyNewEventSignups]= useState(false);
  const [discordNotifyNewDiscordComments, setDiscordNotifyNewDiscordComments] = useState(false);

  // ── Site information ──
  const [siteTexts, setSiteTexts] = useState<SiteTexts>(() => parseSiteTexts(undefined));
  const { enabled: languages } = useLanguages();
  const base = baseLanguage(languages);
  const [siteUrl,         setSiteUrl]         = useState('');
  const [contactEmail,    setContactEmail]    = useState('');
  const [senderEmail,     setSenderEmail]     = useState('');
  const [senderName,      setSenderName]      = useState('');
  const [ownerName,       setOwnerName]       = useState('');
  const [ownerOrgNr,      setOwnerOrgNr]      = useState('');
  const [ownerAddress,    setOwnerAddress]    = useState('');
  const [ownerVatNr,      setOwnerVatNr]      = useState('');
  const [ownerPhone,      setOwnerPhone]      = useState('');
  const [instagram,       setInstagram]       = useState('');
  const [facebook,        setFacebook]        = useState('');
  const [linkedin,        setLinkedin]        = useState('');

  // Sync local state with the settings. After the first load only what changed in the database, so that
  // saving one card (or a module) never throws away unsaved edits in another.
  const synced = useRef<typeof settings>(undefined);
  useEffect(() => {
    if (!settings) return;
    const before = synced.current;
    synced.current = settings;
    const changed = (key: string) => !before || before[key] !== settings[key];
    if (changed('admin_email')) setLocalEmail(settings['admin_email'] ?? '');
    if (changed('notify_new_users')) setNotifyNewUsers(      settings['notify_new_users']               !== 'false');
    if (changed('notify_new_enrollments')) setNotifyNewEnrollments(settings['notify_new_enrollments']         !== 'false');
    if (changed('notify_new_reviews')) setNotifyNewReviews(    settings['notify_new_reviews']             !== 'false');
    if (changed('reflection_email_notifications')) setNotifyNewReflections(settings['reflection_email_notifications'] !== 'false');
    if (changed('notify_new_bookings')) setNotifyNewBookings(   settings['notify_new_bookings']            !== 'false');
    if (changed('notify_new_event_signups')) setNotifyNewEventSignups(settings['notify_new_event_signups']      !== 'false');
    if (changed('notify_new_discord_comments')) setNotifyDiscordComments(settings['notify_new_discord_comments']   === 'true');
    if (changed('discord_admin_channel_id')) setDiscordAdminChannelId(      settings['discord_admin_channel_id']        ?? '');
    if (changed('discord_notify_new_users')) setDiscordNotifyNewUsers(      settings['discord_notify_new_users']        === 'true');
    if (changed('discord_notify_new_enrollments')) setDiscordNotifyNewEnrollments(settings['discord_notify_new_enrollments']  === 'true');
    if (changed('discord_notify_new_reviews')) setDiscordNotifyNewReviews(    settings['discord_notify_new_reviews']      === 'true');
    if (changed('discord_notify_new_reflections')) setDiscordNotifyNewReflections(settings['discord_notify_new_reflections']  === 'true');
    if (changed('discord_notify_new_bookings')) setDiscordNotifyNewBookings(   settings['discord_notify_new_bookings']     === 'true');
    if (changed('discord_notify_new_event_signups')) setDiscordNotifyNewEventSignups(settings['discord_notify_new_event_signups']=== 'true');
    if (changed('discord_notify_new_discord_comments')) setDiscordNotifyNewDiscordComments(settings['discord_notify_new_discord_comments'] === 'true');
    if (Object.keys(siteTextValues(parseSiteTexts(undefined))).some(changed)) setSiteTexts(parseSiteTexts(settings));
    if (changed('site_url')) setSiteUrl(      settings['site_url']          ?? '');
    if (changed('contact_email')) setContactEmail( settings['contact_email']     ?? '');
    if (changed('sender_email')) setSenderEmail(  settings['sender_email']      ?? '');
    if (changed('sender_name')) setSenderName(   settings['sender_name']       ?? '');
    if (changed('owner_name')) setOwnerName(    settings['owner_name']        ?? '');
    if (changed('owner_org_nr')) setOwnerOrgNr(   settings['owner_org_nr']      ?? '');
    if (changed('owner_address')) setOwnerAddress( settings['owner_address']     ?? '');
    if (changed('owner_vat_nr')) setOwnerVatNr(   settings['owner_vat_nr']      ?? '');
    if (changed('owner_phone')) setOwnerPhone(   settings['owner_phone']       ?? '');
    if (changed('social_instagram')) setInstagram(    settings['social_instagram']  ?? '');
    if (changed('social_facebook')) setFacebook(     settings['social_facebook']   ?? '');
    if (changed('social_linkedin')) setLinkedin(     settings['social_linkedin']   ?? '');
  }, [settings]);

  // What each card saves. Compared with the stored settings to tell whether something is unsaved.
  const notifyValues: Record<string, string> = {
    admin_email: localEmail.trim(),
    notify_new_users: String(notifyNewUsers),
    notify_new_enrollments: String(notifyNewEnrollments),
    notify_new_reviews: String(notifyNewReviews),
    reflection_email_notifications: String(notifyNewReflections),
    notify_new_bookings: String(notifyNewBookings),
    notify_new_event_signups: String(notifyNewEventSignups),
    notify_new_discord_comments: String(notifyDiscordComments),
    discord_admin_channel_id: discordAdminChannelId.trim(),
    discord_notify_new_users: String(discordNotifyNewUsers),
    discord_notify_new_enrollments: String(discordNotifyNewEnrollments),
    discord_notify_new_reviews: String(discordNotifyNewReviews),
    discord_notify_new_reflections: String(discordNotifyNewReflections),
    discord_notify_new_bookings: String(discordNotifyNewBookings),
    discord_notify_new_event_signups: String(discordNotifyNewEventSignups),
    discord_notify_new_discord_comments: String(discordNotifyNewDiscordComments),
  };
  const brandValues: Record<string, string> = {
    ...siteTextValues(siteTexts),
    site_url: siteUrl.trim(),
    contact_email: contactEmail.trim(),
    sender_email: senderEmail.trim(),
    sender_name: senderName.trim(),
    owner_name: ownerName.trim(),
    owner_org_nr: ownerOrgNr.trim(),
    owner_address: ownerAddress.trim(),
    owner_vat_nr: ownerVatNr.trim(),
    owner_phone: ownerPhone.trim(),
    social_instagram: instagram.trim(),
    social_facebook: facebook.trim(),
    social_linkedin: linkedin.trim(),
  };
  /** Notifications that are on until they have been switched off. */
  const onByDefault = (key: string) => key === 'reflection_email_notifications'
    || (key.startsWith('notify_new_') && key !== 'notify_new_discord_comments');
  const stored = (key: string, value: string) =>
    settings?.[key]?.trim() || (onByDefault(key) ? 'true' : value === 'false' ? 'false' : '');
  const differs = (values: Record<string, string>) =>
    !!settings && Object.entries(values).some(([key, value]) => value !== stored(key, value));
  useUnsavedGuard(differs(brandValues));
  useUnsavedGuard(differs(notifyValues));

  const saveSettings = async (values: Record<string, string>) => {
    const error = await saveAdminSettings(values);
    // Known at once, so that the card does not count as unsaved until it has been fetched again.
    if (!error) for (const queryKey of [['admin-settings'], PRIVATE_SETTINGS_KEY]) {
      queryClient.setQueryData<Record<string, string>>(queryKey, (old) => ({ ...old, ...values }));
    }
    return error;
  };

  const handleNotifySave = async () => {
    // Never save an address that could not be read: the empty field would replace it.
    if (privateFailed) { toast.error(t('common.saveFailed', { msg: t('settings.notify.notLoaded') })); return; }
    setNotifySaving(true);
    const failed = await saveSettings(notifyValues);
    setNotifySaving(false);
    if (failed) { toast.error(t('common.saveFailed', { msg: failed.message })); return; }
    setNotifySaved(true);
    queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    queryClient.invalidateQueries({ queryKey: PRIVATE_SETTINGS_KEY });
    setTimeout(() => setNotifySaved(false), 2500);
  };

  const handleBrandSave = async () => {
    setBrandSaving(true);
    const failed = await saveSettings(brandValues);
    setBrandSaving(false);
    if (failed) { toast.error(t('common.saveFailed', { msg: failed.message })); return; }
    setBrandSaved(true);
    queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    queryClient.invalidateQueries({ queryKey: ['site-settings'] });
    setTimeout(() => setBrandSaved(false), 2500);
  };

  const anyEmailEnabled = notifyNewUsers || notifyNewEnrollments || notifyNewReviews || notifyNewReflections || notifyNewBookings || notifyNewEventSignups || notifyDiscordComments;
  const anyDiscordEnabled = discordNotifyNewUsers || discordNotifyNewEnrollments || discordNotifyNewReviews || discordNotifyNewReflections || discordNotifyNewBookings || discordNotifyNewEventSignups || discordNotifyNewDiscordComments;

  type NotifyRow = {
    label: string;
    desc: string;
    emailChecked: boolean;
    onEmailChange: (v: boolean) => void;
    discordChecked: boolean;
    onDiscordChange: (v: boolean) => void;
  };
  const notifyRows: NotifyRow[] = [
    {
      label: t('settings.notify.users'),
      desc: t('settings.notify.usersDesc'),
      emailChecked: notifyNewUsers,
      onEmailChange: setNotifyNewUsers,
      discordChecked: discordNotifyNewUsers,
      onDiscordChange: setDiscordNotifyNewUsers,
    },
    {
      label: t('settings.notify.enrollments'),
      desc: t('settings.notify.enrollmentsDesc'),
      emailChecked: notifyNewEnrollments,
      onEmailChange: setNotifyNewEnrollments,
      discordChecked: discordNotifyNewEnrollments,
      onDiscordChange: setDiscordNotifyNewEnrollments,
    },
    {
      label: t('settings.notify.reviews'),
      desc: t('settings.notify.reviewsDesc'),
      emailChecked: notifyNewReviews,
      onEmailChange: setNotifyNewReviews,
      discordChecked: discordNotifyNewReviews,
      onDiscordChange: setDiscordNotifyNewReviews,
    },
    {
      label: t('settings.notify.reflections'),
      desc: t('settings.notify.reflectionsDesc'),
      emailChecked: notifyNewReflections,
      onEmailChange: setNotifyNewReflections,
      discordChecked: discordNotifyNewReflections,
      onDiscordChange: setDiscordNotifyNewReflections,
    },
    {
      label: t('settings.notify.bookings'),
      desc: t('settings.notify.bookingsDesc'),
      emailChecked: notifyNewBookings,
      onEmailChange: setNotifyNewBookings,
      discordChecked: discordNotifyNewBookings,
      onDiscordChange: setDiscordNotifyNewBookings,
    },
    {
      label: t('settings.notify.eventSignups'),
      desc: t('settings.notify.eventSignupsDesc'),
      emailChecked: notifyNewEventSignups,
      onEmailChange: setNotifyNewEventSignups,
      discordChecked: discordNotifyNewEventSignups,
      onDiscordChange: setDiscordNotifyNewEventSignups,
    },
    {
      label: t('settings.notify.discordComments'),
      desc: t('settings.notify.discordCommentsDesc'),
      emailChecked: notifyDiscordComments,
      onEmailChange: setNotifyDiscordComments,
      discordChecked: discordNotifyNewDiscordComments,
      onDiscordChange: setDiscordNotifyNewDiscordComments,
    },
  ];

  if (isLoading) return (
    <div className="flex justify-center py-8">
      <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
    </div>
  );

  return (
    <>
      {/* ── Site information ─────────────────────────────────────── */}
      <div className={`${CARD} space-y-5`}>
        <div>
          <h3 className="font-semibold text-foreground mb-0.5">{t('settings.site.title')}</h3>
          <p className="text-sm text-muted-foreground">
            {t('settings.site.intro')}
          </p>
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label id="settings-site-name">{t('setup.checks.site_name')}</Label>
            <div role="group" aria-labelledby="settings-site-name" className="grid sm:grid-cols-2 gap-2">
              {languages.map((lang) => (
                <div key={lang} className="relative">
                  <span aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground select-none">{lang.toUpperCase()}</span>
                  <Input aria-label={`${t('setup.checks.site_name')} (${languageName(lang)})`} lang={lang} className="pl-10"
                    value={readText(siteTexts, 'name', lang, languages)}
                    onChange={(e) => setSiteTexts((cur) => writeText(cur, 'name', lang, e.target.value, languages))}
                    placeholder={(lang !== base && localized(siteTexts, 'name', lang)) || siteConfig.name} />
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label id="settings-tagline">{t('settings.site.tagline')}</Label>
            <div role="group" aria-labelledby="settings-tagline" className="grid sm:grid-cols-2 gap-2">
              {languages.map((lang) => (
                <div key={lang} className="relative">
                  <span aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground select-none">{lang.toUpperCase()}</span>
                  <Input aria-label={`${t('settings.site.tagline')} (${languageName(lang)})`} lang={lang} className="pl-10"
                    value={readText(siteTexts, 'tagline', lang, languages)}
                    onChange={(e) => setSiteTexts((cur) => writeText(cur, 'tagline', lang, e.target.value, languages))}
                    placeholder={(lang !== base && localized(siteTexts, 'tagline', lang)) || t('settings.site.taglinePlaceholder', { lng: lang })} />
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t('settings.site.taglineHint')}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="settings-owner-name">{t('setup.checks.owner_name')}</Label>
            <Input id="settings-owner-name" value={ownerName} onChange={e => setOwnerName(e.target.value)}
              placeholder={siteConfig.owner.name} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="settings-owner-org-nr">{t('setup.checks.owner_org_nr')}</Label>
            <Input id="settings-owner-org-nr" value={ownerOrgNr} onChange={e => setOwnerOrgNr(e.target.value)}
              placeholder="XXXXXX-XXXX" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="settings-address">{t('settings.site.address')}</Label>
            <Input id="settings-address" value={ownerAddress} onChange={e => setOwnerAddress(e.target.value)}
              placeholder={t('settings.site.addressPlaceholder')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="settings-vat-nr">{t('settings.site.vatNr')}</Label>
            <Input id="settings-vat-nr" value={ownerVatNr} onChange={e => setOwnerVatNr(e.target.value)}
              placeholder="SE556000000001" />
            <p className="text-xs text-muted-foreground">{t('settings.site.vatNrHint')}</p>
          </div>
          <BusinessInfoWarning />
          <div className="space-y-1.5">
            <Label htmlFor="settings-site-url">{t('setup.checks.site_url')}</Label>
            <Input id="settings-site-url" value={siteUrl} onChange={e => setSiteUrl(e.target.value)}
              placeholder={siteConfig.url} type="url" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="settings-contact-email">{t('setup.checks.contact_email')}</Label>
              <p className="text-xs text-muted-foreground">{t('settings.site.contactEmailHint')}</p>
              <Input id="settings-contact-email" value={contactEmail} onChange={e => setContactEmail(e.target.value)}
                placeholder={siteConfig.contactEmail} type="email" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-phone">{t('settings.site.phone')}</Label>
              <Input id="settings-phone" value={ownerPhone} onChange={e => setOwnerPhone(e.target.value)}
                placeholder={siteConfig.owner.phone || '+46 70 000 00 00'} type="tel" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="settings-sender-email">{t('email.senderEmail')}</Label>
              <p className="text-xs text-muted-foreground">{t('settings.site.senderEmailHint')}</p>
              <Input id="settings-sender-email" value={senderEmail} onChange={e => setSenderEmail(e.target.value)}
                placeholder={t('settings.site.senderEmailPlaceholder')} type="email" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-sender-name">{t('email.senderName')}</Label>
              <p className="text-xs text-muted-foreground">{t('settings.site.senderNameHint')}</p>
              <Input id="settings-sender-name" value={senderName} onChange={e => setSenderName(e.target.value)}
                placeholder={siteConfig.owner.name || t('settings.site.yourName')} />
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium leading-none">{t('settings.site.themeDesign')}</p>
            <button
              type="button"
              onClick={onGoToDesign}
              className="flex items-center gap-2 w-full text-left rounded-lg border border-border bg-muted/40 hover:bg-muted/70 transition-colors px-3 py-2.5"
            >
              <Palette className="w-4 h-4 text-accent shrink-0" />
              <span className="text-sm">
                {t('settings.site.movedToDesignBefore')} <span className="font-medium">{t('tabs.design')}</span>.
              </span>
              <ChevronRight className="w-4 h-4 text-muted-foreground ml-auto shrink-0" />
            </button>
          </div>

          <div className="pt-1">
            <p className="text-xs font-medium text-muted-foreground mb-2">{t('settings.site.social')}</p>
            <div className="space-y-2">
              <Input aria-label="Instagram" value={instagram} onChange={e => setInstagram(e.target.value)}
                placeholder="https://www.instagram.com/..." />
              <Input aria-label="Facebook" value={facebook} onChange={e => setFacebook(e.target.value)}
                placeholder="https://www.facebook.com/..." />
              <Input aria-label="LinkedIn" value={linkedin} onChange={e => setLinkedin(e.target.value)}
                placeholder="https://www.linkedin.com/in/..." />
            </div>
          </div>
        </div>

        <Button onClick={handleBrandSave} disabled={brandSaving} className="w-full">
          {brandSaving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
          {brandSaved ? t('common.saved') : t('settings.site.save')}
        </Button>
        <div className="border-t border-border pt-5"><DefaultLanguageSettings /></div>
      </div>

      {/* ── Notifications ────────────────────────────────────────── */}
      <div className={`${CARD} space-y-5`}>
        {/* Heading */}
        <div>
          <h3 className="font-semibold text-foreground mb-0.5">{t('settings.notify.title')}</h3>
          <p className="text-sm text-muted-foreground">
            {t('settings.notify.intro')}
          </p>
        </div>

        {/* Toggles with double columns */}
        <div className="rounded-lg border border-border overflow-hidden">
          {/* Column headings */}
          <div className="flex items-center justify-end px-4 py-2 bg-muted/60 border-b border-border gap-3">
            <span className="text-xs font-medium text-muted-foreground w-12 text-center">{t('settings.notify.emailColumn')}</span>
            <span className="text-xs font-medium text-muted-foreground w-12 text-center">Discord</span>
          </div>
          <div className="divide-y divide-border">
            {notifyRows.map(row => (
              <div key={row.label} className="flex items-center px-4 py-3 bg-muted/40">
                <div className="flex-1 min-w-0 mr-3">
                  <p className="font-medium text-sm">{row.label}</p>
                  <p className="text-xs text-muted-foreground">{row.desc}</p>
                </div>
                <div className="flex gap-3 shrink-0">
                  <div className="w-12 flex justify-center">
                    <Switch aria-label={`${row.label}: ${t('settings.notify.emailColumn')}`} checked={row.emailChecked} onCheckedChange={row.onEmailChange} />
                  </div>
                  <div className="w-12 flex justify-center">
                    <Switch aria-label={`${row.label}: Discord`} checked={row.discordChecked} onCheckedChange={row.onDiscordChange} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Email address */}
        <div className="space-y-1.5">
          <Label htmlFor="settings-email">{t('settings.notify.email')}</Label>
          <Input
            id="settings-email"
            type="email"
            value={localEmail}
            onChange={e => setLocalEmail(e.target.value)}
            placeholder={siteConfig.contactEmail}
            disabled={!anyEmailEnabled}
          />
        </div>

        {/* Discord channel ID */}
        <div className="space-y-1.5">
          <Label htmlFor="settings-discord-channel">{t('settings.notify.discordChannel')}</Label>
          <Input
            id="settings-discord-channel"
            value={discordAdminChannelId}
            onChange={e => setDiscordAdminChannelId(e.target.value)}
            placeholder={t('settings.notify.idPlaceholder')}
            disabled={!anyDiscordEnabled}
          />
          <p className="text-xs text-muted-foreground">{t('settings.notify.discordChannelHint')}</p>
        </div>

        {/* Save */}
        <Button onClick={handleNotifySave} disabled={notifySaving} className="w-full">
          {notifySaving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
          {notifySaved ? t('common.saved') : t('settings.notify.save')}
        </Button>
      </div>
    </>
  );
}
