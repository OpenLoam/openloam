import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AiKeysSettings } from '@/components/admin/AiKeysSettings';
import { DiscordCheck } from '@/components/admin/DiscordCheck';
import { IntegrationsCard } from '@/components/admin/IntegrationsCard';
import { SettingsSaveButton } from '@/components/admin/SettingsSaveButton';
import { siteConfig } from '@/config/site';
import { useLanguage } from '@/hooks/useLanguage';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { helpTopicUrl } from '@/lib/helpLinks';

const CARD = 'bg-card border border-border rounded-xl card-shadow p-6 space-y-4';

/** Admin → Connections: everything that ties the site to other services. Admins only. */
export function ConnectionsTab() {
  return (
    <div className="max-w-lg space-y-6">
      <IntegrationsCard />
      <DiscordSettings />
      <BookingLinkSettings />
      <AiKeysSettings />
    </div>
  );
}

/** The Discord server and the bot's name. The channel for notices to admin is under Settings → Notifications. */
function DiscordSettings() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const help = helpTopicUrl('discord', language);
  const form = useSettingsForm(['discord_guild_id', 'discord_bot_name']);
  return (
    <div className={CARD}>
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">Discord</h3>
        <p className="text-sm text-muted-foreground">{t('connections.discordIntro')}</p>
        {help && (
          <a href={help} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">
            {t('settings.notify.discordHelp')}
          </a>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="discord-guild-id">{t('settings.notify.guildId')}</Label>
        <Input id="discord-guild-id" value={form.value('discord_guild_id')} disabled={!form.ready}
          placeholder={t('settings.notify.idPlaceholder')} aria-describedby="discord-guild-id-hint"
          onChange={(e) => form.set('discord_guild_id', e.target.value)} />
        <p id="discord-guild-id-hint" className="text-xs text-muted-foreground">{t('settings.notify.guildIdHint')}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="discord-bot-name">{t('settings.site.botName')}</Label>
        <Input id="discord-bot-name" value={form.value('discord_bot_name')} disabled={!form.ready}
          placeholder={siteConfig.discordBotName} onChange={(e) => form.set('discord_bot_name', e.target.value)} />
      </div>
      <SettingsSaveButton form={form} label={t('connections.saveDiscord')} />
      <DiscordCheck />
    </div>
  );
}

function BookingLinkSettings() {
  const { t } = useTranslation('admin');
  const form = useSettingsForm(['booking_url']);
  return (
    <div className={CARD}>
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">{t('settings.site.bookingUrl')}</h3>
        <p className="text-sm text-muted-foreground">{t('connections.bookingIntro')}</p>
      </div>
      <Input type="url" aria-label={t('settings.site.bookingUrl')} value={form.value('booking_url')} disabled={!form.ready}
        placeholder={siteConfig.bookingUrl || 'https://cal.com/...'} onChange={(e) => form.set('booking_url', e.target.value)} />
      <SettingsSaveButton form={form} label={t('connections.saveBooking')} />
    </div>
  );
}
