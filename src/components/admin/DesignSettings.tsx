import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Loader2, Play, RotateCcw, Palette, Check } from 'lucide-react';
import {
  DEFAULT_TOKENS, MOTION_LEVELS, parseDesignTokens, publicThemeVars, sanitizeHeroSolidColor,
  type DesignTokens,
} from '@/lib/designTokens';
import { loadFont } from '@/lib/fonts';
import { mergeHeaderNav, reconcileFreshTokens } from '@/lib/headerNav';
import { fetchLatestDesignTokens } from '@/lib/designTokensDb';
import { DESIGN_PRESETS, applyPresetTokens, presetSwatches } from '@/lib/designPresets';
import { resolveSectionStyle } from '@/lib/blocks/blockDefaults';
import { sectionPresentation } from '@/lib/blocks/sectionStyle';
import { BlockDefaultsSettings } from '@/components/admin/design/BlockDefaultsSettings';
import { PresetPicker } from './design/PresetPicker';
import { CustomPresetsPanel } from './design/CustomPresetsPanel';
import { DesignAiPanel } from './design/DesignAiPanel';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { useCustomPresets } from '@/hooks/useCustomPresets';
import { customPresetIdFromRef, customPresetRef } from '@/lib/customPresets';
import { Section, SegRadio, ColorField, FontSelect, FontPairPicker } from './design/controls';
import { ContrastCheck } from './design/ContrastCheck';
import { SiteImagesSettings } from './design/SiteImagesSettings';
import { cssVarsToStyle, HEADER_STYLES, SITE_IMAGE_KEYS, translatedOpts } from './design/controlsUtils';
import { HeroSettings } from './design/HeroSettings';
import { MenuSettings } from './MenuSettings';
import { sameJson } from '@/lib/undoHistory';
import { confirmLeave } from '@/lib/leaveGuard';
import { useTranslation } from 'react-i18next';

// ── Theme-specific option lists (labels: admin namespace, design.*) ────
const BASE_SIZES = [15, 16, 17, 18] as const;
const HEADING_WEIGHTS = [400, 500, 600, 700] as const;
const TRACKING: readonly DesignTokens['typography']['headingTracking'][] = ['tight', 'normal', 'wide'];
const SHADOWS: readonly DesignTokens['shape']['shadow'][] = ['none', 'soft', 'medium'];
const BUTTONS: readonly DesignTokens['shape']['buttonStyle'][] = ['square', 'rounded', 'pill'];
const SPACINGS: readonly DesignTokens['layout']['sectionSpacing'][] = ['compact', 'normal', 'airy'];
const WIDTHS: readonly DesignTokens['layout']['contentWidth'][] = ['narrow', 'normal', 'wide'];

export function DesignSettings() {
  const { t } = useTranslation('admin');
  const { siteName } = useSiteSettings();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<DesignTokens>(DEFAULT_TOKENS);
  const [saved, setSaved] = useState<DesignTokens>(DEFAULT_TOKENS);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [subTab, setSubTab] = useState('tema');

  const { data } = useQuery({
    queryKey: ['admin-design-tokens'],
    queryFn: async () => {
      const { data } = await supabase
        .from('admin_settings')
        .select('key, value')
        .in('key', ['design_tokens', 'primary_color']);
      const map: Record<string, string> = {};
      (data ?? []).forEach((r) => { map[r.key] = r.value; });
      return map;
    },
    staleTime: 60 * 1000,
  });

  const formRef = useRef(form);
  const savedRef = useRef(saved);
  formRef.current = form;
  savedRef.current = saved;
  useEffect(() => {
    if (!data) return;
    const tokens = parseDesignTokens(data['design_tokens'] ?? null, data['primary_color'] ?? null);
    // Without unsaved changes the whole theme is replaced; otherwise only the header's layout/link style is taken in.
    const next = reconcileFreshTokens(formRef.current, savedRef.current, tokens);
    setForm(next.form);
    setSaved(next.saved);
    loadFont(tokens.typography.headingFont);
    loadFont(tokens.typography.bodyFont);
  }, [data]);

  // Typed patch helpers.
  const patch = useCallback(<K extends keyof DesignTokens>(key: K, value: DesignTokens[K]) => {
    setForm((f) => {
      const next = { ...f, [key]: value, preset: undefined };
      // Changed back by hand: the preset applies again.
      const back = { ...next, preset: savedRef.current.preset };
      return sameJson(back, savedRef.current) ? back : next;
    });
  }, []);
  const patchColors = (p: Partial<DesignTokens['colors']>) => patch('colors', { ...form.colors, ...p });
  const patchTypo = (p: Partial<DesignTokens['typography']>) => patch('typography', { ...form.typography, ...p });
  const patchShape = (p: Partial<DesignTokens['shape']>) => patch('shape', { ...form.shape, ...p });
  const patchLayout = (p: Partial<DesignTokens['layout']>) => patch('layout', { ...form.layout, ...p });
  const patchHeader = (p: Partial<DesignTokens['header']>) => patch('header', { ...form.header, ...p });
  // Per-page heroes are now edited in the page builder (Admin → Pages). Old
  // per-page overrides in the theme apply to pages that do not yet have a block version
  // and are therefore kept when switching preset.
  const applyPreset = (tokens: DesignTokens) => {
    // The header's layout/link style belongs to the Meny tab and does not follow the preset.
    const clean = mergeHeaderNav(applyPresetTokens(form, tokens), form);
    setForm(clean);
    loadFont(clean.typography.headingFont);
    loadFont(clean.typography.bodyFont);
  };

  // Custom presets have `tokens.preset = custom:<id>`; a deleted reference counts as "custom theme".
  const { presets: customPresets } = useCustomPresets();
  const findActive = (ref: string | undefined): { id: string; label: string } | undefined => {
    const builtin = DESIGN_PRESETS.find((p) => p.id === ref);
    if (builtin) return { id: builtin.id, label: presetLabel(builtin) };
    const customId = customPresetIdFromRef(ref);
    const custom = customId ? customPresets.find((p) => p.id === customId) : undefined;
    return custom ? { id: customPresetRef(custom.id), label: custom.name } : undefined;
  };
  const presetLabel = (p: (typeof DESIGN_PRESETS)[number]) => t(`design.presetList.${p.id}.label`);
  const activePreset = findActive(form.preset);
  const savedPreset = findActive(saved.preset);

  const sectionStyle = resolveSectionStyle(undefined, form);
  const sectionPreview = sectionPresentation(sectionStyle);
  const previewVars = useMemo(() => cssVarsToStyle(publicThemeVars(form)), [form]);
  /** Times the motion has been played in the preview. 0 ⇒ it stands still. */
  const [motionPlay, setMotionPlay] = useState(0);
  const surface = form.colors.surface === 'dark' ? 'dark' : undefined;
  const dirty = useMemo(() => !sameJson(form, saved), [form, saved]);
  useUnsavedGuard(dirty);
  const images = useSettingsForm(SITE_IMAGE_KEYS);
  const headerLayout = form.header.layout ?? 'standard';
  const headerLinkStyle = form.header.linkStyle ?? 'plain';

  const handleSave = async () => {
    setSaving(true);
    const now = new Date().toISOString();
    // Layout/link style are saved from the Meny tab: take the latest saved values from the database
    // so a stale form value never overwrites them. Free hero colour is sanitised.
    const latest = await fetchLatestDesignTokens();
    const merged = latest ? mergeHeaderNav(form, latest) : form;
    const toSave: DesignTokens = { ...merged, hero: sanitizeHeroSolidColor(merged.hero) };
    const { error } = await supabase.from('admin_settings').upsert([
      { key: 'design_tokens', value: JSON.stringify(toSave), updated_at: now },
      { key: 'primary_color', value: toSave.colors.primary, updated_at: now },
    ]);
    setSaving(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    setForm(toSave);
    setSaved(toSave);
    setJustSaved(true);
    queryClient.invalidateQueries({ queryKey: ['admin-design-tokens'] });
    queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    queryClient.invalidateQueries({ queryKey: ['design-tokens'] });
    setTimeout(() => setJustSaved(false), 2500);
  };

  const handleReset = () => {
    applyPreset(DEFAULT_TOKENS);
    // A preset leaves the block defaults and the motion alone; a full reset does not.
    setForm((f) => ({ ...f, sectionDefaults: undefined, blockDefaults: undefined, motion: undefined }));
  };

  // The menu is saved separately (admin_settings.navigation) and has no theme preview.
  if (subTab === 'meny') {
    return (
      <Tabs value={subTab} onValueChange={(tab) => confirmLeave(() => setSubTab(tab), 'menu')}>
        <DesignSubTabs />
        <TabsContent value="meny" className="mt-0"><MenuSettings /></TabsContent>
      </Tabs>
    );
  }

  return (
    <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
      {/* ── Controls ─────────────────────────────────────────── */}
      <div className="min-w-0">
        <Tabs value={subTab} onValueChange={setSubTab}>
          <DesignSubTabs />

          {/* ─────────── Tema ─────────── */}
          <TabsContent value="tema" className="space-y-5 mt-0">
            {/* Presets */}
            <PresetPicker
              items={[
                ...DESIGN_PRESETS.map((p) => ({
                  id: p.id,
                  label: presetLabel(p),
                  description: t(`design.presetList.${p.id}.description`),
                  swatches: presetSwatches(p.tokens),
                  fonts: { heading: p.tokens.typography.headingFont, body: p.tokens.typography.bodyFont },
                })),
                ...customPresets.map((p) => ({
                  id: customPresetRef(p.id),
                  label: p.name,
                  badge: t('design.customPresets.badge'),
                  description: t('design.customPresets.itemDesc'),
                  swatches: presetSwatches(p.tokens),
                  fonts: { heading: p.tokens.typography.headingFont, body: p.tokens.typography.bodyFont },
                })),
              ]}
              activeId={activePreset?.id}
              currentLabel={activePreset?.label}
              statusText={
                activePreset
                  ? t(form.preset === saved.preset ? 'design.presetActive' : 'design.presetActiveUnsaved', { name: activePreset.label })
                  : savedPreset
                    ? t('design.presetCustomFrom', { name: savedPreset.label })
                    : t('design.presetCustom')
              }
              onSelect={(id) => {
                const preset = DESIGN_PRESETS.find((x) => x.id === id);
                if (preset) { applyPreset({ ...preset.tokens }); return; }
                const customId = customPresetIdFromRef(id);
                const custom = customId ? customPresets.find((x) => x.id === customId) : undefined;
                if (custom) applyPreset({ ...custom.tokens, preset: id });
              }}
            />

            <CustomPresetsPanel current={form} onSaved={(ref) => setForm((f) => ({ ...f, preset: ref }))} />

            {/* On top of the saved theme, which is what the AI has read: two tries in a row must not mix. */}
            <DesignAiPanel
              current={saved}
              onTry={(tokens) => {
                setForm(tokens);
                loadFont(tokens.typography.headingFont);
                loadFont(tokens.typography.bodyFont);
              }}
            />

            {/* Colours */}
            <Section title={t('design.colors')} desc={t('design.colorsDesc')}>
              <div className="grid sm:grid-cols-2 gap-4">
                <ColorField label={t('design.colorPrimary')} value={form.colors.primary} seed="#3d664b"
                  onChange={(v) => patchColors({ primary: v ?? '#3d664b' })} />
                <ColorField label={t('design.colorAccent')} value={form.colors.accent} optional seed={form.colors.primary}
                  onChange={(v) => patchColors({ accent: v })} />
                <ColorField label={t('design.colorBackground')} value={form.colors.background} optional seed="#f2f2ee"
                  onChange={(v) => patchColors({ background: v })} />
                <ColorField label={t('design.colorSection')} value={form.colors.sectionBg} optional seed="#eef2ee"
                  onChange={(v) => patchColors({ sectionBg: v })} />
              </div>
              <div className="space-y-1.5">
                <Label id="design-surface">{t('design.surface.label')}</Label>
                <SegRadio labelledBy="design-surface"
                  value={surface ?? 'light'}
                  options={[{ v: 'light', label: t('design.surface.light') }, { v: 'dark', label: t('design.surface.dark') }]}
                  onChange={(v) => patchColors({ surface: v === 'dark' ? 'dark' : undefined })}
                />
                {surface && <p className="text-xs text-muted-foreground">{t('design.surface.darkHint')}</p>}
              </div>
              <ContrastCheck
                tokens={form}
                onAutoContrastChange={(on) => setForm((f) => ({ ...f, autoContrast: on ? true : undefined, preset: undefined }))}
              />
            </Section>

            {/* Typography */}
            <Section title={t('design.typography')}>
              <FontPairPicker
                heading={form.typography.headingFont}
                body={form.typography.bodyFont}
                onPick={(h, b) => patchTypo({ headingFont: h, bodyFont: b })}
              />
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="design-heading-font">{t('design.headingFont')}</Label>
                  <FontSelect id="design-heading-font" value={form.typography.headingFont} onChange={(v) => patchTypo({ headingFont: v })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="design-body-font">{t('design.bodyFont')}</Label>
                  <FontSelect id="design-body-font" value={form.typography.bodyFont} onChange={(v) => patchTypo({ bodyFont: v })} />
                </div>
              </div>
              <div
                className="rounded-lg border border-border p-4 bg-background text-foreground"
                data-surface={surface}
                style={{ fontFamily: 'var(--font-heading)', ...cssVarsToStyle(publicThemeVars(form)) }}
              >
                <div style={{ fontFamily: 'var(--font-heading)', fontWeight: form.typography.headingWeight, letterSpacing: 'var(--heading-tracking)' }} className="text-2xl">
                  {t('design.fontSample')}
                </div>
                <div style={{ fontFamily: 'var(--font-body)' }} className="text-sm text-muted-foreground mt-1">
                  {t('design.bodySample')}
                </div>
              </div>
              <div className="grid sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="design-settings-base-size">{t('design.baseSize')}</Label>
                  <Select value={String(form.typography.baseSize)} onValueChange={(v) => patchTypo({ baseSize: Number(v) as typeof BASE_SIZES[number] })}>
                    <SelectTrigger id="design-settings-base-size"><SelectValue /></SelectTrigger>
                    <SelectContent>{BASE_SIZES.map((s) => <SelectItem key={s} value={String(s)}>{s} px</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="design-settings-heading-weight">{t('design.headingWeight')}</Label>
                  <Select value={String(form.typography.headingWeight)} onValueChange={(v) => patchTypo({ headingWeight: Number(v) as typeof HEADING_WEIGHTS[number] })}>
                    <SelectTrigger id="design-settings-heading-weight"><SelectValue /></SelectTrigger>
                    <SelectContent>{HEADING_WEIGHTS.map((w) => <SelectItem key={w} value={String(w)}>{w}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label id="design-heading-tracking">{t('design.headingTracking')}</Label>
                  <SegRadio labelledBy="design-heading-tracking" value={form.typography.headingTracking} options={translatedOpts(t, TRACKING, 'design.tracking')} onChange={(v) => patchTypo({ headingTracking: v })} />
                </div>
              </div>
            </Section>

            {/* Form */}
            <Section title={t('design.shape')}>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label id="design-radius">{t('design.radius')}</Label>
                  <span className="text-sm font-mono text-muted-foreground">{form.shape.radius} px</span>
                </div>
                <Slider aria-labelledby="design-radius" value={[form.shape.radius]} min={0} max={24} step={1} onValueChange={([v]) => patchShape({ radius: v })} />
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label id="design-shadow-label">{t('design.shadowLabel')}</Label>
                  <SegRadio labelledBy="design-shadow-label" value={form.shape.shadow} options={translatedOpts(t, SHADOWS, 'design.shadow')} onChange={(v) => patchShape({ shadow: v })} />
                </div>
                <div className="space-y-1.5">
                  <Label id="design-button-style">{t('design.buttonStyle')}</Label>
                  <SegRadio labelledBy="design-button-style" value={form.shape.buttonStyle} options={translatedOpts(t, BUTTONS, 'design.button')} onChange={(v) => patchShape({ buttonStyle: v })} />
                </div>
              </div>
            </Section>

            {/* Layout */}
            <Section title={t('design.layout')}>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label id="design-section-spacing">{t('design.sectionSpacing')}</Label>
                  <SegRadio labelledBy="design-section-spacing" value={form.layout.sectionSpacing} options={translatedOpts(t, SPACINGS, 'design.spacing')} onChange={(v) => patchLayout({ sectionSpacing: v })} />
                </div>
                <div className="space-y-1.5">
                  <Label id="design-content-width">{t('design.contentWidth')}</Label>
                  <SegRadio labelledBy="design-content-width" value={form.layout.contentWidth} options={translatedOpts(t, WIDTHS, 'design.width')} onChange={(v) => patchLayout({ contentWidth: v })} />
                </div>
              </div>
            </Section>

            {/* Motion. No built-in preset sets it, so the chosen preset stays marked. */}
            <Section title={t('design.motion.title')} desc={t('design.motion.desc')}>
              <Label id="design-motion" className="sr-only">{t('design.motion.title')}</Label>
              <SegRadio labelledBy="design-motion" value={form.motion ?? 'none'} options={translatedOpts(t, ['none', ...MOTION_LEVELS] as const, 'design.motion.levels')}
                onChange={(v) => { setForm((f) => ({ ...f, motion: v === 'none' ? undefined : v })); setMotionPlay((n) => n + 1); }} />
              {form.motion && (
                <Button type="button" variant="outline" size="sm" onClick={() => setMotionPlay((n) => n + 1)}>
                  <Play className="w-3.5 h-3.5 mr-2" aria-hidden="true" />{t('design.motion.replay')}
                </Button>
              )}
            </Section>

            {/* Central defaults for blocks. No preset sets them, so the chosen preset stays marked. */}
            <Section title={t('design.blockDefaults.title')} desc={t('design.blockDefaults.desc')}>
              <BlockDefaultsSettings
                tokens={form}
                onChange={({ sectionDefaults, blockDefaults }) => setForm((f) => ({ ...f, sectionDefaults, blockDefaults }))}
              />
            </Section>

            {/* Header */}
            <Section title={t('design.header')} desc={t('design.headerDesc')}>
              <div className="space-y-1.5">
                <Label id="design-header-color">{t('design.headerColor')}</Label>
                <SegRadio labelledBy="design-header-color" value={form.header.style} options={translatedOpts(t, HEADER_STYLES, 'design.headerStyles')} onChange={(v) => patchHeader({ style: v })} />
                <p className="text-xs text-muted-foreground">
                  {t(`design.headerHints.${form.header.style}`)}
                </p>
              </div>
              <p className="text-xs text-muted-foreground">{t('design.headerNavMoved')}</p>
            </Section>

            {/* Default hero (under Sidhuvud) */}
            <Section titleId="design-hero-title" title={t('design.standardHero')} desc={t('design.standardHeroDesc')}>
              <HeroSettings tokens={form} onChange={(hero) => patch('hero', hero)} />
            </Section>

            <SiteImagesSettings form={images} />
          </TabsContent>

        </Tabs>
      </div>

      {/* ── Live preview + save ────────────────────── */}
      <div className="lg:sticky lg:top-4 space-y-3">
        <div className="rounded-xl border border-border overflow-hidden text-foreground" style={previewVars} data-surface={surface} data-motion={motionPlay ? form.motion : undefined}>
          <div className="text-[10px] uppercase tracking-widest text-muted-foreground px-3 py-1.5 bg-muted/50 border-b border-border flex items-center gap-1.5">
            <Palette className="w-3 h-3" /> {t('common.preview')}
          </div>
          {/* Hero area with header */}
          <div className="relative">
            <div
              className="flex items-center justify-between gap-3 px-4 py-2"
              style={{
                background: form.header.style === 'transparent' ? 'transparent' : 'var(--header-bg)',
                color: 'var(--header-fg)',
                borderBottom: form.header.style === 'transparent' ? 'none' : '1px solid var(--header-border)',
                ...(form.header.style === 'transparent'
                  ? { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 }
                  : {}),
              }}
            >
              {(() => {
                const name = <span style={{ fontFamily: 'var(--font-heading)', fontWeight: 'var(--heading-weight)' }} className="text-sm shrink-0">{siteName}</span>;
                // The first link is shown as the "active page" according to the chosen link style.
                const active: React.CSSProperties = headerLinkStyle === 'pill'
                  ? { color: 'var(--header-fg)', background: 'color-mix(in srgb, currentColor 14%, transparent)', borderRadius: 999, padding: '1px 8px' }
                  : headerLinkStyle === 'underline'
                    ? { color: 'var(--header-fg)', textDecoration: 'underline', textUnderlineOffset: 4, textDecorationThickness: 2 }
                    : { color: 'var(--header-fg)' };
                const links = (
                  <span className="flex gap-3 text-xs items-center" style={{ color: 'var(--header-fg-muted)' }}>
                    <span style={active}>{t('design.previewNav.courses')}</span><span>{t('design.previewNav.blog')}</span><span>{t('design.previewNav.about')}</span>
                  </span>
                );
                const cta = <span className="text-[10px] px-2 py-1 border shrink-0" style={{ borderColor: 'currentColor', borderRadius: 'var(--btn-radius)' }}>{t('design.previewNav.login')}</span>;
                if (headerLayout === 'logoCenter') return <><div className="flex-1">{links}</div>{name}<div className="flex-1 flex justify-end">{cta}</div></>;
                if (headerLayout === 'linksRight') return <>{name}<div className="flex items-center gap-3">{links}{cta}</div></>;
                return <>{name}{links}{cta}</>;
              })()}
            </div>
            {/* No padding on the element with the background, and room for the horizon lines below the text, as in a real hero. */}
            <div style={{ background: 'var(--hero-bg)', color: 'var(--hero-fg)' }}>
              <div className="px-5 pt-5 pb-12 min-h-[150px] flex flex-col justify-end gap-2">
                <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 'var(--heading-weight)', letterSpacing: 'var(--heading-tracking)' }} className="text-xl leading-tight">
                  {t('design.previewSample.hero')}
                </div>
                <div className="flex gap-2">
                  <span className="text-xs px-3 py-1.5" style={{ background: 'hsl(var(--accent))', color: 'hsl(var(--accent-foreground))', borderRadius: 'var(--btn-radius)' }}>{t('design.previewSample.primary')}</span>
                  <span className="text-xs px-3 py-1.5 border" style={{ borderColor: 'var(--hero-fg)', borderRadius: 'var(--btn-radius)' }}>{t('design.previewSample.secondary')}</span>
                </div>
              </div>
            </div>
          </div>
          {/* A section with the block defaults */}
          <div className={`${sectionPreview.outerClass} px-4 py-3 text-xs ${sectionStyle.align === 'center' ? 'text-center' : ''}`}>
            <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 'var(--heading-weight)' }} className="text-sm">{t('design.blockDefaults.previewTitle')}</div>
            <div style={{ fontFamily: 'var(--font-body)' }}>{t('design.blockDefaults.previewText')}</div>
          </div>
          {/* Light area with card. A new key draws it again, which replays the motion. */}
          <div key={motionPlay} data-reveal={motionPlay ? 'in' : undefined} className="p-4" style={{ background: 'hsl(var(--background))', fontSize: 'var(--base-font-size)' }}>
            <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 'var(--heading-weight)', color: 'hsl(var(--foreground))' }} className="text-base mb-2">{t('design.previewNav.courses')}</div>
            <div className="p-3 card-shadow" style={{ background: 'hsl(var(--card))', borderRadius: 'var(--radius)', color: 'hsl(var(--card-foreground))' }}>
              <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 'var(--heading-weight)' }} className="text-sm">{t('design.previewSample.cardTitle')}</div>
              <div style={{ fontFamily: 'var(--font-body)' }} className="text-xs mt-1">{t('design.previewSample.cardText')}</div>
              <span className="inline-block mt-2 text-xs px-2.5 py-1" style={{ color: 'hsl(var(--primary-foreground))', background: 'hsl(var(--primary))', borderRadius: 'var(--btn-radius)' }}>{t('design.previewSample.badge')}</span>
            </div>
          </div>
        </div>

        <Button onClick={handleSave} disabled={saving || !dirty} className="w-full">
          {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
          {justSaved ? t('common.saved') : dirty ? t('design.save') : t('design.savedState')}
        </Button>
        <Button onClick={handleReset} variant="ghost" size="sm" className="w-full text-muted-foreground">
          <RotateCcw className="w-4 h-4 mr-2" /> {t('design.reset')}
        </Button>
        {dirty && <p className="text-xs text-center text-muted-foreground">{t('design.unsaved')}</p>}
      </div>
    </div>
  );
}

function DesignSubTabs() {
  const { t } = useTranslation('admin');
  return (
    <TabsList className="mb-4">
      <TabsTrigger value="tema">{t('design.tabTheme')}</TabsTrigger>
      <TabsTrigger value="meny">{t('design.tabMenu')}</TabsTrigger>
    </TabsList>
  );
}
