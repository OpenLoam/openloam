import { useContext } from 'react';
import { LanguageContext } from '@/contexts/languageContextValue';

export const useLanguage = () => useContext(LanguageContext);
