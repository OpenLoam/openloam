import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { DEFAULT_LANGUAGE_QUERY_KEY, useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { LANGUAGES_QUERY_KEY, useLanguages } from '@/hooks/useLanguages';
import { DEFAULT_LANGUAGE_KEY, cacheDefaultLanguage } from '@/lib/defaultLanguage';
import {
  INSTALLED_LANGUAGES, LANGUAGES_KEY, cacheEnabledLanguages, cleanEnabled, serializeEnabledLanguages,
  type AppLanguage,
} from '@/lib/languages';

/**
 * Admin → Settings: the languages the site offers and its default language.
 * The default language can never be switched off, so at least one is always on.
 */
export function DefaultLanguageSettings() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { defaultLanguage, isLoaded: defaultLoaded } = useDefaultLanguage();
  const { enabled, isLoaded: languagesLoaded } = useLanguages();
  const [busy, setBusy] = useState(false);
  const disabled = !defaultLoaded || !languagesLoaded || busy;

  const save = async (key: string, value: string): Promise<boolean> => {
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key, value, updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (error) toast.error(t('common.saveFailed', { msg: error.message }));
    return !error;
  };

  const changeDefault = async (next: AppLanguage) => {
    if (!await save(DEFAULT_LANGUAGE_KEY, next)) return;
    queryClient.setQueryData(DEFAULT_LANGUAGE_QUERY_KEY, next);
    cacheDefaultLanguage(next);
    toast.success(t('defaultLanguage.saved'));
  };

  const toggle = async (code: AppLanguage, on: boolean) => {
    const next = cleanEnabled(on ? [...enabled, code] : enabled.filter((c) => c !== code));
    if (!await save(LANGUAGES_KEY, serializeEnabledLanguages(next))) return;
    queryClient.setQueryData(LANGUAGES_QUERY_KEY, next);
    cacheEnabledLanguages(next);
    toast.success(t('languages.saved'));
  };

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <div>
          <h4 className="font-medium text-foreground mb-0.5">{t('languages.title')}</h4>
          <p className="text-sm text-muted-foreground">{t('languages.intro')}</p>
        </div>
        <div className="space-y-2">
          {INSTALLED_LANGUAGES.map(({ code, name }) => (
            <div key={code} className="flex items-center gap-2">
              <Checkbox
                id={`language-${code}`}
                checked={enabled.includes(code)}
                disabled={disabled || (code === defaultLanguage && enabled.includes(code))}
                onCheckedChange={(v) => toggle(code, v === true)}
              />
              <Label htmlFor={`language-${code}`} className="cursor-pointer">
                {name}
                {code === defaultLanguage && <span className="text-muted-foreground font-normal"> ({t('languages.isDefault')})</span>}
              </Label>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t('languages.hint')}</p>
      </div>

      <div className="space-y-4">
        <div>
          <h4 className="font-medium text-foreground mb-0.5">{t('defaultLanguage.title')}</h4>
          <p className="text-sm text-muted-foreground">{t('defaultLanguage.intro')}</p>
        </div>
        <RadioGroup
          value={defaultLanguage}
          onValueChange={changeDefault}
          disabled={disabled}
          aria-label={t('defaultLanguage.title')}
        >
          {INSTALLED_LANGUAGES.filter(({ code }) => enabled.includes(code)).map(({ code, name }) => (
            <div key={code} className="flex items-center gap-2">
              <RadioGroupItem value={code} id={`default-language-${code}`} />
              <Label htmlFor={`default-language-${code}`} className="cursor-pointer">{name}</Label>
            </div>
          ))}
        </RadioGroup>
        <p className="text-xs text-muted-foreground">{t('defaultLanguage.hint')}</p>
      </div>
    </div>
  );
}
