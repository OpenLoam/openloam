import { useTranslation } from 'react-i18next';
import { siteConfig } from '@/config/site';

/**
 * Banner for the demo site. Only shown when the build has VITE_DEMO_MODE=true;
 * without the flag nothing is rendered. The text lives in common.json (`demoBanner`).
 */
export function DemoBanner() {
  const { t } = useTranslation();
  if (!siteConfig.demoMode) return null;
  return (
    <div role="status" className="w-full bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">
      {t('demoBanner')}
    </div>
  );
}
