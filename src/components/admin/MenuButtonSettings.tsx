import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useLanguage } from '@/hooks/useLanguage';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { LinkField } from '@/components/admin/links/LinkField';
import { route } from '@/lib/routes';
import { sameFormValues } from '@/lib/leaveGuard';
import { INSTALLED_LANGUAGES } from '@/lib/languages';
import { MENU_BUTTON_LABELS_KEY, parseMenuButtonLabels, serializeMenuButtonLabels, type MenuButtonLabels } from '@/lib/menuButton';

/**
 * The contact button in the main menu (`nav_cta_*` in admin_settings, read by Navbar), with its own save
 * button. In Design → Menu, whose form is also named 'menu'. Holds only what has been changed, so that saving something else in the tab never undoes it.
 */
export function MenuButtonSettings({ settings }: { settings: Record<string, string> | undefined }) {
  const { t, i18n } = useTranslation('admin');
  const { language } = useLanguage();
  const { defaultLanguage } = useDefaultLanguage();
  const queryClient = useQueryClient();
  const [edits, setEdits] = useState<{ enabled?: boolean; labels?: MenuButtonLabels; href?: string }>({});
  const [saving, setSaving] = useState(false);
  const stored = {
    enabled: settings?.['nav_cta_enabled'] !== 'false',
    labels: parseMenuButtonLabels(settings?.[MENU_BUTTON_LABELS_KEY], settings?.['nav_cta_label']),
    href: settings?.['nav_cta_href'] ?? '',
  };
  const enabled = edits.enabled ?? stored.enabled;
  const labels = { ...stored.labels, ...edits.labels };
  const href = edits.href ?? stored.href;
  useUnsavedGuard(!sameFormValues({ enabled, labels, href }, stored), 'menu');
  if (!settings) return null;

  const save = async () => {
    setSaving(true);
    const updated_at = new Date().toISOString();
    const { error } = await supabase.from('admin_settings').upsert([
      { key: 'nav_cta_enabled', value: String(enabled), updated_at },
      { key: MENU_BUTTON_LABELS_KEY, value: serializeMenuButtonLabels(labels), updated_at },
      { key: 'nav_cta_href', value: href.trim(), updated_at },
    ]);
    if (error) {
      toast.error(t('common.saveFailed', { msg: error.message }));
    } else {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['site-settings'] }),
      ]);
      setEdits({});
      toast.success(t('common.saved'));
    }
    setSaving(false);
  };

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <Label htmlFor="menu-button-enabled">{t('settings.site.navCta')}</Label>
          <p className="text-xs text-muted-foreground">{t('settings.site.navCtaHint')}</p>
        </div>
        <Switch id="menu-button-enabled" checked={enabled} onCheckedChange={(v) => setEdits({ ...edits, enabled: v })} />
      </div>
      {enabled && (
        <div className="grid sm:grid-cols-2 gap-3">
          {INSTALLED_LANGUAGES.map(({ code, name }) => (
            <div key={code} className="space-y-1.5">
              <Label htmlFor={`menu-button-label-${code}`} className="text-sm text-muted-foreground">{t('settings.site.buttonText')} ({name})</Label>
              <Input id={`menu-button-label-${code}`} lang={code} value={labels[code]} placeholder={i18n.getFixedT(code, 'nav')('bookCta')}
                onChange={(e) => setEdits({ ...edits, labels: { ...labels, [code]: e.target.value } })} />
            </div>
          ))}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="menu-button-href" className="text-sm text-muted-foreground">{t('settings.site.link')}</Label>
            {/* One address for all visitors: the site's default language. */}
            <LinkField id="menu-button-href" label={t('settings.site.link')} lang={defaultLanguage} value={href}
              onChange={(v) => setEdits({ ...edits, href: v })} placeholder={route('contact', language)} />
            <p className="text-[11px] text-muted-foreground">{t('settings.site.linkHint')}</p>
          </div>
        </div>
      )}
      <Button type="button" size="sm" onClick={save} disabled={saving || Object.keys(edits).length === 0}>
        {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
        {t('settings.site.navCtaSave')}
      </Button>
    </div>
  );
}
