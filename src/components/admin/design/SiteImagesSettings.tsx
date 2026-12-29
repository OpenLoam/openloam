import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image as ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MediaLibrary } from '@/components/MediaLibrary';
import { SettingsSaveButton } from '@/components/admin/SettingsSaveButton';
import type { SettingsForm } from '@/hooks/useSettingsForm';
import { Section } from './controls';
import type { SITE_IMAGE_KEYS } from './controlsUtils';

type ImageKey = (typeof SITE_IMAGE_KEYS)[number];

const FIELDS: { key: ImageKey; text: 'logo' | 'favicon' | 'ogImage'; placeholder: string; hint: string; box: string; img: string }[] = [
  { key: 'logo_url', text: 'logo', placeholder: 'logoPlaceholder', hint: 'logoHint', box: 'w-24 h-14 rounded-lg', img: 'max-h-12 max-w-full' },
  { key: 'favicon_url', text: 'favicon', placeholder: 'faviconPlaceholder', hint: 'faviconHint', box: 'w-10 h-10 rounded', img: 'w-6 h-6' },
  { key: 'og_image_url', text: 'ogImage', placeholder: 'ogPlaceholder', hint: 'ogHint', box: 'w-24 h-14 rounded-lg', img: 'max-h-12 max-w-full' },
];

/**
 * Design → Theme: logo, favicon and sharing image (moved from Settings). Saved with their own button in their own
 * `admin_settings` keys, never together with the theme. The form lives in DesignSettings, so that a visit to the Menu
 * sub-tab keeps unsaved changes, as it does for the theme.
 */
export function SiteImagesSettings({ form }: { form: SettingsForm<ImageKey> }) {
  const { t } = useTranslation('admin');
  const [picking, setPicking] = useState<ImageKey | null>(null);
  return (
    <Section title={t('design.siteImages.title')} desc={t('design.siteImages.desc')}>
      {FIELDS.map(({ key, text, placeholder, hint, box, img }) => {
        const url = form.value(key);
        const label = t(`settings.site.${text}`);
        return (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`site-image-${key}`}>{label}</Label>
            <div className="flex items-center gap-3">
              {(url || key === 'logo_url') && (
                <div className={`${box} border border-border bg-muted flex items-center justify-center overflow-hidden shrink-0`}>
                  {url
                    // A new element per address: one that could not be shown must not hide the next.
                    ? <img key={url} src={url} alt={label} className={`${img} object-contain`} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                    : <span className="text-[11px] text-muted-foreground px-1 text-center">{t('settings.site.logoNone')}</span>}
                </div>
              )}
              <div className="flex-1 min-w-0 space-y-2">
                <Button type="button" variant="outline" size="sm" className="w-full h-auto min-h-9 whitespace-normal" disabled={!form.ready} onClick={() => setPicking(key)}
                  aria-label={`${t('settings.site.pickFromMedia')}: ${label}`}>
                  <ImageIcon className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                  {t('settings.site.pickFromMedia')}
                </Button>
                <Input id={`site-image-${key}`} value={url} disabled={!form.ready} className="text-xs"
                  placeholder={t(`settings.site.${placeholder}`)} aria-describedby={`site-image-${key}-hint`}
                  onChange={(e) => form.set(key, e.target.value)} />
              </div>
            </div>
            <p id={`site-image-${key}-hint`} className="text-xs text-muted-foreground">{t(`settings.site.${hint}`)}</p>
          </div>
        );
      })}
      <SettingsSaveButton form={form} label={t('design.siteImages.save')} />
      <MediaLibrary open={picking !== null} onClose={() => setPicking(null)}
        onSelect={(url) => { if (picking) form.set(picking, url); setPicking(null); }} />
    </Section>
  );
}
