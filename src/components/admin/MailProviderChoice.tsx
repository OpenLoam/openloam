import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { MAIL_PROVIDERS, MAIL_PROVIDER_KEY, MAIL_PROVIDER_NAMES } from '@/lib/mailProvider';

/**
 * Tells the site which email service is used (`admin_settings.mail_provider`).
 * It does not switch service: MAIL_PROVIDER and the key are edge secrets.
 */
export function MailProviderChoice() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { mailProvider, isLoaded } = useSiteSettings();
  const [busy, setBusy] = useState(false);

  const change = async (value: string) => {
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: MAIL_PROVIDER_KEY, value, updated_at: new Date().toISOString(),
    });
    if (!error) await queryClient.invalidateQueries({ queryKey: ['site-settings'] });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    toast.success(t('common.saved'));
  };

  return (
    <div className="space-y-1.5 py-1">
      <p className="text-xs font-medium text-foreground">{t('integrations.mailProvider.label')}</p>
      <RadioGroup
        value={mailProvider}
        onValueChange={change}
        disabled={!isLoaded || busy}
        aria-label={t('integrations.mailProvider.label')}
        className="flex gap-4"
      >
        {MAIL_PROVIDERS.map((id) => (
          <div key={id} className="flex items-center gap-2">
            <RadioGroupItem value={id} id={`mail-provider-${id}`} />
            <Label htmlFor={`mail-provider-${id}`} className="cursor-pointer">{MAIL_PROVIDER_NAMES[id]}</Label>
          </div>
        ))}
      </RadioGroup>
      <p className="text-xs text-muted-foreground">{t('integrations.mailProvider.hint')}</p>
    </div>
  );
}
