import { Suspense, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, Image as ImageIcon, Loader2, Plus, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MediaLibrary } from '@/components/MediaLibrary';
import { ModuleSettings } from '@/components/admin/ModuleSettings';
import { PartLoading } from '@/components/PageLoading';
import { lazyPart } from '@/lib/lazyPage';
import { CourseDialog } from '@/components/admin/courses/CourseDialog';
import { ColorField } from '@/components/admin/design/controls';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { useModules } from '@/hooks/useModules';
import { siteConfig } from '@/config/site';
import { DESIGN_PRESETS, applyPresetTokens } from '@/lib/designPresets';
import type { DesignTokens } from '@/lib/designTokens';
import { loadFont } from '@/lib/fonts';
import { integrationStatus } from '@/lib/integrations';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { StripeConnectSettings } from '@/components/admin/StripeConnectSettings';
import { useStripeConnection } from '@/hooks/useStripeConnection';

// Brings the whole course import with it, so not until the course step is shown.
const ImportCourseButton = lazyPart(() => import('@/components/admin/CourseExportImport').then((m) => ({ default: m.ImportCourseButton })));

export type GuideTab = 'kurser' | 'installningar' | 'design' | 'betalningar';

const saveSetting = (key: string, value: string) =>
  supabase.from('admin_settings').upsert({ key, value, updated_at: new Date().toISOString() });

function StepHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <h3 tabIndex={-1} className="font-semibold text-foreground outline-none">{title}</h3>
      <p className="text-sm text-muted-foreground mt-0.5">{desc}</p>
    </div>
  );
}

/** Step 1: the site's name and contact details (same `admin_settings` keys as Settings). */
export function SiteStep({ settings }: { settings: Record<string, string> }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [name, setName] = useState(settings['site_name'] ?? '');
  const [tagline, setTagline] = useState(settings['site_tagline'] ?? '');
  const [email, setEmail] = useState(settings['contact_email'] ?? '');
  const [owner, setOwner] = useState(settings['owner_name'] ?? '');
  const { saved } = useUnsavedForm({ name, tagline, email, owner }, { name: 'setup-guide' });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    const results = await Promise.all([
      saveSetting('site_name', name.trim()),
      saveSetting('site_tagline', tagline.trim()),
      saveSetting('contact_email', email.trim()),
      saveSetting('owner_name', owner.trim()),
    ]);
    setSaving(false);
    const failed = results.find((r) => r.error);
    if (failed?.error) { toast.error(t('setupGuide.saveFailed', { msg: failed.error.message })); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    queryClient.invalidateQueries({ queryKey: ['site-settings'] });
    saved();
    toast.success(t('setupGuide.saved'));
  };

  return (
    <div className="space-y-4">
      <StepHeader title={t('setupGuide.site.title')} desc={t('setupGuide.site.desc')} />
      <div className="space-y-1.5">
        <Label htmlFor="guide-site-name">{t('setupGuide.site.name')}</Label>
        <Input id="guide-site-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={siteConfig.name} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="guide-site-tagline">{t('setupGuide.site.tagline')}</Label>
        <Input id="guide-site-tagline" value={tagline} onChange={(e) => setTagline(e.target.value)} />
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="guide-site-email">{t('setupGuide.site.email')}</Label>
          <Input id="guide-site-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="guide-site-owner">{t('setupGuide.site.owner')}</Label>
          <Input id="guide-site-owner" value={owner} onChange={(e) => setOwner(e.target.value)} />
        </div>
      </div>
      <Button onClick={save} disabled={saving}>
        {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
        {t('setupGuide.save')}
      </Button>
    </div>
  );
}

/**
 * Step 2: preset, main colour and logo. Saved as in the Design tab (`design_tokens` +
 * `primary_color`), the logo in `logo_url`.
 */
export function AppearanceStep({ logoUrl, onGoTo }: { logoUrl: string; onGoTo: (tab: GuideTab) => void }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { tokens } = useDesignTokens();
  const [form, setForm] = useState<DesignTokens>(tokens);
  const [logo, setLogo] = useState(logoUrl);
  const { saved } = useUnsavedForm({ form, logo }, { name: 'setup-guide' });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const choosePreset = (p: (typeof DESIGN_PRESETS)[number]) => {
    const next = applyPresetTokens(form, p.tokens);
    setForm(next);
    loadFont(next.typography.headingFont);
    loadFont(next.typography.bodyFont);
  };

  const save = async () => {
    setSaving(true);
    const now = new Date().toISOString();
    const { error } = await supabase.from('admin_settings').upsert([
      { key: 'design_tokens', value: JSON.stringify(form), updated_at: now },
      { key: 'primary_color', value: form.colors.primary, updated_at: now },
      { key: 'logo_url', value: logo.trim(), updated_at: now },
    ]);
    setSaving(false);
    if (error) { toast.error(t('setupGuide.saveFailed', { msg: error.message })); return; }
    for (const key of [['admin-design-tokens'], ['admin-settings'], ['design-tokens'], ['site-settings']]) {
      queryClient.invalidateQueries({ queryKey: key });
    }
    saved();
    toast.success(t('setupGuide.saved'));
  };

  return (
    <div className="space-y-5">
      <StepHeader title={t('setupGuide.appearance.title')} desc={t('setupGuide.appearance.desc')} />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('setupGuide.appearance.preset')}</legend>
        <div className="grid sm:grid-cols-2 gap-2">
          {DESIGN_PRESETS.map((p) => {
            const active = form.preset === p.id;
            const label = t(`design.presetList.${p.id}.label`);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => choosePreset(p)}
                className={`rounded-lg border p-3 text-left flex items-center gap-2 transition-colors ${
                  active ? 'border-primary ring-2 ring-primary bg-primary/5' : 'border-border hover:bg-muted/50'
                }`}
              >
                <span className="flex gap-1 shrink-0" aria-hidden="true">
                  {[p.tokens.colors.primary, p.tokens.colors.accent ?? p.tokens.colors.primary, p.tokens.colors.background ?? '#ffffff'].map((c, i) => (
                    <span key={i} className="w-4 h-4 rounded-full border border-border" style={{ background: c }} />
                  ))}
                </span>
                <span className="text-sm font-medium flex-1 min-w-0 truncate">{label}</span>
                {active && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                    <Check className="w-3 h-3" aria-hidden="true" /> {t('setupGuide.appearance.presetSelected')}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </fieldset>

      <ColorField
        label={t('setupGuide.appearance.color')}
        value={form.colors.primary}
        seed="#3d664b"
        onChange={(v) => setForm((f) => ({ ...f, colors: { ...f.colors, primary: v ?? '#3d664b' }, preset: undefined }))}
      />

      <div className="space-y-1.5">
        <p id="setup-logo-label" className="text-sm font-medium leading-none">{t('setupGuide.appearance.logo')}</p>
        <div role="group" aria-labelledby="setup-logo-label" className="flex items-center gap-3">
          <div className="w-24 h-14 rounded-lg border border-border bg-muted flex items-center justify-center overflow-hidden shrink-0">
            {logo ? (
              <img src={logo} alt={t('setupGuide.appearance.logoAlt')} className="max-h-12 max-w-full object-contain" />
            ) : (
              <span className="text-[11px] text-muted-foreground px-1 text-center">{t('setupGuide.appearance.logoNone')}</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setPickerOpen(true)}>
              <ImageIcon className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
              {t('setupGuide.appearance.logoPick')}
            </Button>
            {logo && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setLogo('')}>
                <X className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                {t('setupGuide.appearance.logoRemove')}
              </Button>
            )}
          </div>
        </div>
      </div>
      <MediaLibrary open={pickerOpen} onClose={() => setPickerOpen(false)} onSelect={(url) => { setLogo(url); setPickerOpen(false); }} />

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={saving}>
          {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
          {t('setupGuide.save')}
        </Button>
        <Button variant="link" className="px-0" onClick={() => onGoTo('design')}>
          {t('setupGuide.appearance.moreInDesign')}
        </Button>
      </div>
    </div>
  );
}

/** Step 3: modules. Reuses the card from Settings (saves immediately on click). */
export function ModulesStep() {
  const { t } = useTranslation('admin');
  return (
    <div className="space-y-4">
      <StepHeader title={t('setupGuide.modules.title')} desc={t('setupGuide.modules.desc')} />
      <ModuleSettings />
    </div>
  );
}

/** Step 4: the first course — an empty course (unpublished, same dialog as Courses), import, or jump to Courses. */
export function CourseStep({ courseCount, coursesEnabled, onGoTo }: {
  courseCount: number | undefined;
  coursesEnabled: boolean;
  onGoTo: (tab: GuideTab) => void;
}) {
  const { t } = useTranslation('admin');
  const [dialogOpen, setDialogOpen] = useState(false);
  if (!coursesEnabled) {
    return (
      <div className="space-y-4">
        <StepHeader title={t('setupGuide.course.title')} desc={t('setupGuide.course.disabled')} />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <StepHeader title={t('setupGuide.course.title')} desc={t('setupGuide.course.desc')} />
      <p className="text-sm" role="status">
        {courseCount ? t('setupGuide.course.have', { count: courseCount }) : t('setupGuide.course.none')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setDialogOpen(true)}>
          <Plus className="w-4 h-4 mr-2" aria-hidden="true" />
          {t('setupGuide.course.create')}
        </Button>
        <Suspense fallback={<PartLoading className="py-0" />}><ImportCourseButton /></Suspense>
        <Button variant="link" onClick={() => onGoTo('kurser')}>{t('setupGuide.course.goTo')}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('setupGuide.course.importHint')}</p>
      <CourseDialog open={dialogOpen} onClose={() => setDialogOpen(false)} course={null} />
    </div>
  );
}

/** Step 5: payments — information only. Stripe keys are set as Supabase secrets (docs/self-hosting.md). */
export function PaymentsStep({ onGoTo }: { onGoTo: (tab: GuideTab) => void }) {
  const { t } = useTranslation('admin');
  const { paymentsAllowed } = useModules();
  const status = integrationStatus('stripe');
  // Stripe Connect: the choice is only shown when the installation has a platform (status requires admin).
  const { state: connect } = useStripeConnection();
  const [choice, setChoice] = useState<'keys' | 'platform' | null>(null);
  const platform = connect.platformConfigured ? connect : null;
  const mode = choice ?? (platform?.status === 'connected' ? 'platform' : 'keys');
  const keysInfo = (
    <>
      {status === 'server' && <p className="text-sm text-muted-foreground">{t('setupGuide.payments.serverStatus')}</p>}
      <p className="text-sm text-muted-foreground">{t('setupGuide.payments.howTo')}</p>
    </>
  );
  return (
    <div className="space-y-4">
      <StepHeader title={t('setupGuide.payments.title')} desc={t('setupGuide.payments.desc')} />
      <p className="text-sm font-medium" role="status">
        {paymentsAllowed ? t('setupGuide.payments.moduleOn') : t('setupGuide.payments.moduleOff')}
      </p>
      {platform ? (
        <>
          <RadioGroup value={mode} onValueChange={(v) => setChoice(v as 'keys' | 'platform')} aria-label={t('setupGuide.payments.modeLabel')}>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="keys" id="payments-mode-keys" />
              <Label htmlFor="payments-mode-keys">{t('setupGuide.payments.modeKeys')}</Label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="platform" id="payments-mode-platform" />
              <Label htmlFor="payments-mode-platform">
                {t('setupGuide.payments.modePlatform', { platform: platform.platformName ?? t('stripeConnect.platformFallback') })}
              </Label>
            </div>
          </RadioGroup>
          {mode === 'keys' ? keysInfo : <StripeConnectSettings />}
        </>
      ) : keysInfo}
      {/* Payment settings live on Payments, which is hidden while the module is off (then: Settings → Modules). */}
      <Button variant="outline" onClick={() => onGoTo(paymentsAllowed ? 'betalningar' : 'installningar')}>
        {t(paymentsAllowed ? 'setupGuide.payments.goToPayments' : 'setupGuide.payments.goToSettings')}
      </Button>
    </div>
  );
}
