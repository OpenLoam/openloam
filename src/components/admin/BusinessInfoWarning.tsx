import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useModules } from '@/hooks/useModules';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { missingBusinessInfo } from '@/lib/businessInfo';

/** Warns when payments are on but the seller details required for online sales are missing. */
export function BusinessInfoWarning() {
  const { t } = useTranslation('admin');
  const { paymentsAllowed, isLoaded: modulesLoaded } = useModules();
  const { ownerNameRaw, ownerAddress, ownerOrgNr, isLoaded } = useSiteSettings();
  if (!isLoaded || !modulesLoaded) return null;
  const missing = missingBusinessInfo({ ownerName: ownerNameRaw, ownerAddress, ownerOrgNr }, paymentsAllowed);
  if (missing.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="business-info-warning"
      className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
      <p>
        {t('businessInfo.warning', {
          fields: missing.map((f) => t(`businessInfo.fields.${f}`)).join(', '),
        })}
      </p>
    </div>
  );
}
