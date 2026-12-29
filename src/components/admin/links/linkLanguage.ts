import { createContext, useContext } from 'react';
import { useLanguage } from '@/hooks/useLanguage';
import type { AppLanguage } from '@/lib/languages';

/** The language of the page or text being edited. Set by the form around the link fields, e.g. the page editor. */
export const LinkLanguageContext = createContext<AppLanguage | null>(null);

/** The language whose addresses the page picker gives: the field's own, the form's, or else the interface's. */
export function useLinkLanguage(own?: AppLanguage): AppLanguage {
  const form = useContext(LinkLanguageContext);
  const { language } = useLanguage();
  return own ?? form ?? language;
}
