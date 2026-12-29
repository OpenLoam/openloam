import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/switch';
import { checkThemeContrast, MIN_CONTRAST } from '@/lib/contrast';
import { publicThemeVars, type DesignTokens } from '@/lib/designTokens';

/**
 * Warns when a colour combination in the theme falls below 4.5:1 (WCAG AA) and lets admin
 * turn on automatic darkening (`autoContrast`). Calculates on the finished CSS variables,
 * so the warning shows exactly what the visitor gets.
 */
export function ContrastCheck({
  tokens, onAutoContrastChange,
}: { tokens: DesignTokens; onAutoContrastChange: (on: boolean) => void }) {
  const { t } = useTranslation('admin');
  const failing = useMemo(
    () => checkThemeContrast(publicThemeVars(tokens)).filter((r) => !r.ok),
    [tokens],
  );
  const auto = tokens.autoContrast === true;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-foreground">{t('design.contrast.autoLabel')}</p>
          <p className="text-xs text-muted-foreground">{t('design.contrast.autoDesc')}</p>
        </div>
        <Switch checked={auto} onCheckedChange={onAutoContrastChange} aria-label={t('design.contrast.autoLabel')} />
      </div>

      {failing.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-foreground" role="status">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          {t('design.contrast.allOk', { min: MIN_CONTRAST })}
        </p>
      ) : (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-2" role="alert">
          <p className="flex items-center gap-2 text-sm font-medium text-foreground">
            <AlertTriangle className="w-4 h-4 shrink-0 text-destructive" aria-hidden="true" />
            {t('design.contrast.warning', { count: failing.length, min: MIN_CONTRAST })}
          </p>
          <ul className="text-xs text-foreground space-y-0.5 pl-6 list-disc">
            {failing.map((r) => (
              <li key={r.id}>
                {t(`design.contrast.pairs.${r.id}`)}: <span className="font-mono">{r.ratio.toFixed(2)}:1</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
