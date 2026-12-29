import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import type { AppLanguage } from '@/lib/languages';
import { offeredAddressLang } from '@/lib/routes';

/** The language in the one address of a text written in `lang`, for its canonical link (the same rule as the sitemap). */
export function useAddressLanguage(): (lang: AppLanguage) => AppLanguage {
  const { enabled } = useLanguages();
  const { defaultLanguage } = useDefaultLanguage();
  return (lang) => offeredAddressLang(lang, enabled, defaultLanguage);
}
