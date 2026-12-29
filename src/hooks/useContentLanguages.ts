import { useState } from 'react';
import { useLanguages } from '@/hooks/useLanguages';
import { baseLanguage, localized, readText, writeText } from '@/lib/contentTranslations';
import type { AppLanguage } from '@/lib/languages';

/** The language a content form is being written in (chosen with ContentLanguageTabs), and access to its texts. */
export function useContentLanguages() {
  const { enabled } = useLanguages();
  const [picked, setLang] = useState<AppLanguage | null>(null);
  const base = baseLanguage(enabled);
  const lang = picked && enabled.includes(picked) ? picked : base;
  return {
    enabled, base, lang, setLang,
    /** The language's own text. */
    read: <T extends object>(row: T, field: keyof T & string) => readText(row, field, lang, enabled),
    /** What visitors see while the text is empty. */
    fallback: <T extends object>(row: T, field: keyof T & string) => localized(row, field, lang),
    write: <T extends object>(row: T, field: keyof T & string, value: string) => writeText(row, field, lang, value, enabled),
  };
}
