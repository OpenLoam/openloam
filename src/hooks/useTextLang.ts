import { useLanguage } from '@/hooks/useLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { foreignTextLang } from '@/lib/contentTranslations';

/**
 * For the `lang` attribute on content (WCAG 3.1.2): undefined when it is in the visitor's language.
 * `ofText` for fields read with `localized`, `of` for rows with a language of their own (posts, courses).
 */
export function useTextLang() {
  const { language } = useLanguage();
  const { enabled } = useLanguages();
  return {
    ofText: <T extends object>(row: T, field: keyof T & string) => foreignTextLang(row, field, language, enabled),
    of: (lang: string | null | undefined) => (lang && lang !== language ? lang : undefined),
  };
}
