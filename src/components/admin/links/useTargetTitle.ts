import { useTranslation } from 'react-i18next';
import type { AppLanguage } from '@/lib/languages';
import { targetTitle, type LinkTarget } from '@/lib/linkTargets';

/** A target's title in the language; built-in pages have their names in the translations. */
export function useTargetTitle(lang: AppLanguage): (target: LinkTarget) => string {
  const { t } = useTranslation('admin');
  return (target) => (target.group === 'builtin' ? t(`pages.system.names.${target.id}`) : targetTitle(target, lang));
}
