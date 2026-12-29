import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Image as ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { MediaLibrary } from '@/components/MediaLibrary';
import {
  HERO_SOLID_THEME_COLORS, heroSolidContrast, parseHeroSolidColor,
  type DesignTokens, type HeroSolidColor,
} from '@/lib/designTokens';
import { MIN_CONTRAST } from '@/lib/contrast';
import { SegRadio, ColorField } from './controls';
import { HERO_STYLES, translatedOpts } from './controlsUtils';

const CUSTOM = 'custom' as const;
const CUSTOM_SEED = '#3d664b';

/**
 * The default hero's controls (Admin → Design → Tema): style, image + overlay
 * or solid background. Controlled: the form in `DesignSettings` owns the
 * value and saves it together with the rest of the theme.
 */
export function HeroSettings({ tokens, onChange }: {
  tokens: DesignTokens;
  onChange: (hero: DesignTokens['hero']) => void;
}) {
  const { t } = useTranslation('admin');
  const [picker, setPicker] = useState(false);
  const hero = tokens.hero;
  const patch = (p: Partial<DesignTokens['hero']>) => onChange({ ...hero, ...p });
  const pct = Math.round((hero.overlayOpacity ?? 0.55) * 100);

  // Raw value while admin types: an incomplete hex must not switch mode (parseHeroSolidColor ⇒ 'primary').
  const solid: HeroSolidColor = typeof hero.solidColor === 'object' && hero.solidColor !== null
    ? { custom: String(hero.solidColor.custom ?? '') }
    : parseHeroSolidColor(hero.solidColor);
  const solidChoice: string = typeof solid === 'object' ? CUSTOM : solid;
  const solidOptions = [...HERO_SOLID_THEME_COLORS, CUSTOM].map((v) => ({ v, label: t(`design.heroSolid.${v}`) }));
  const setSolid = (v: string) => {
    const next: HeroSolidColor = v === CUSTOM
      ? { custom: typeof solid === 'object' ? solid.custom : CUSTOM_SEED }
      : parseHeroSolidColor(v);
    patch({ solidColor: next });
  };
  const contrast = hero.style === 'solid' ? heroSolidContrast(tokens) : null;
  const lowContrast = contrast !== null && contrast < MIN_CONTRAST;

  return (
    <div className="space-y-4">
      <SegRadio labelledBy="design-hero-title" value={hero.style} options={translatedOpts(t, HERO_STYLES, 'design.heroStyles')} onChange={(v) => patch({ style: v })} />
      {hero.style === 'solid' && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label id="design-hero-solid">{t('design.heroSolid.label')}</Label>
            <SegRadio labelledBy="design-hero-solid" value={solidChoice} options={solidOptions} onChange={setSolid} />
          </div>
          {typeof solid === 'object' && (
            <ColorField label={t('design.heroSolid.customColor')} value={solid.custom} seed={CUSTOM_SEED}
              onChange={(v) => patch({ solidColor: { custom: v ?? '' } })} />
          )}
          {lowContrast && (
            <p role="alert" className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-400">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              {t('design.heroSolid.lowContrast', { ratio: contrast.toFixed(1), min: MIN_CONTRAST })}
            </p>
          )}
        </div>
      )}
      {hero.style === 'image' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setPicker(true)}>
              <ImageIcon className="w-4 h-4 mr-2" />{hero.imageUrl ? t('design.changeImage') : t('design.pickImage')}
            </Button>
            {hero.imageUrl && <span className="text-xs text-muted-foreground truncate">{hero.imageUrl.split('/').pop()}</span>}
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <ColorField label={t('design.overlayColor')} value={hero.overlayColor ?? tokens.colors.primary} seed={tokens.colors.primary}
              onChange={(v) => patch({ overlayColor: v })} />
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label id="design-overlay-strength">{t('design.overlayStrength')}</Label>
                <span className="text-sm font-mono text-muted-foreground">{pct}%</span>
              </div>
              <Slider aria-labelledby="design-overlay-strength" value={[pct]} min={0} max={90} step={5} onValueChange={([v]) => patch({ overlayOpacity: v / 100 })} />
            </div>
          </div>
        </div>
      )}
      <MediaLibrary open={picker} onClose={() => setPicker(false)} onSelect={(url) => { patch({ style: 'image', imageUrl: url }); setPicker(false); }} />
    </div>
  );
}
