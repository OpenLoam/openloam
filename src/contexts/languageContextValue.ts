import { createContext } from 'react';
import type { AppLanguage } from '@/lib/languages';

/** A language code from the register in src/lib/languages.ts. */
export type Language = AppLanguage;

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => Promise<void>;
}

export const LanguageContext = createContext<LanguageContextType>({
  language: 'sv',
  setLanguage: async () => {},
});
