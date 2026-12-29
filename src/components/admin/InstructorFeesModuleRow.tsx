import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useInstructorBilling, useUpdateInstructorBilling } from '@/hooks/useInstructorBilling';
import { useLanguage } from '@/hooks/useLanguage';
import { useTeamMode } from '@/hooks/useTeamMode';
import { UNSETTLED_FEES_QUERY_KEY, useUnsettledFees } from '@/hooks/useUnsettledFees';
import { formatCurrency } from '@/lib/formatDate';
import { canToggleFees } from '@/lib/instructorFeesModule';
import { EXTERNAL_MODULE_REGISTRY } from '@/modules/registry';

/**
 * The instructor fees in the module list. The checkbox is the switch the database reads
 * (`instructor_billing.enabled`), so turning it on starts charging at once with the saved price.
 */
export function InstructorFeesModuleRow() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { billing, isLoaded } = useInstructorBilling();
  const { enabled: teamMode, isLoaded: teamModeLoaded } = useTeamMode();
  const unsettled = useUnsettledFees('all');
  const queryClient = useQueryClient();
  const updateBilling = useUpdateInstructorBilling();
  const [busy, setBusy] = useState(false);

  const def = EXTERNAL_MODULE_REGISTRY.instructorFees;
  const charging = billing.enabled;
  const fee = formatCurrency(billing.feeCents, billing.currency, language);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await updateBilling((latest) => ({ ...latest, enabled: on }));
      // Decides whether the Fees tab stays after turning off. Not awaited: the switch is already saved.
      void queryClient.invalidateQueries({ queryKey: UNSETTLED_FEES_QUERY_KEY });
      toast.success(t('modules.saved'));
    } catch (e) {
      toast.error(t('common.saveFailed', { msg: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const priceKey = `${charging ? 'on' : 'off'}${billing.feeCents > 0 ? 'Price' : 'NoPrice'}` as const;

  return (
    <li className="flex items-start gap-3">
      <Checkbox
        id={`module-${def.id}`}
        checked={charging}
        disabled={busy || !isLoaded || !canToggleFees({ teamMode, charging })}
        onCheckedChange={(v) => void toggle(v === true)}
        aria-describedby="module-instructorFees-notes"
        className="mt-0.5"
      />
      <div>
        <Label htmlFor={`module-${def.id}`} className="font-normal cursor-pointer">
          <span className="font-medium text-foreground">{t(def.labelKey)}</span>
          <span className="block text-xs text-muted-foreground">{t(def.descriptionKey)}</span>
        </Label>
        <div id="module-instructorFees-notes" className="mt-1 space-y-1 text-xs">
          {isLoaded && <p className="text-muted-foreground">{t(`modules.instructorFees.${priceKey}`, { fee })}</p>}
          {isLoaded && teamModeLoaded && !teamMode && (
            <p className="text-amber-800">
              {t(charging ? 'modules.instructorFees.teamModeOffCharging' : 'modules.instructorFees.needsTeamMode')}
            </p>
          )}
          {isLoaded && unsettled === 'some' && (
            <p className="text-amber-800">
              {t(charging ? 'modules.instructorFees.unsettledOn' : 'modules.instructorFees.unsettledOff')}
            </p>
          )}
          {unsettled === 'error' && <p className="text-amber-800">{t('modules.instructorFees.unsettledUnknown')}</p>}
        </div>
      </div>
    </li>
  );
}
