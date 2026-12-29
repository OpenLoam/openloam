import { useCallback, useEffect, useLayoutEffect, useState, ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import {
  cacheDefaultLanguage, detectLanguage, rememberTabLanguage, toSupportedLanguage, writeLanguageCookie,
} from '@/lib/defaultLanguage';
import { FALLBACK_LANGUAGE, cacheEnabledLanguages } from '@/lib/languages';
import { addressLang, inLanguage } from '@/lib/routes';
import { LanguageContext, type Language } from '@/contexts/languageContextValue';

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const { user } = useAuth();
  const userId = user?.id;
  const { defaultLanguage, isLoaded: defaultLoaded } = useDefaultLanguage();
  const { enabled, isLoaded: languagesLoaded, isSettled } = useLanguages();
  const isLoaded = defaultLoaded && isSettled;
  const enabledKey = enabled.join(',');
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const ofAddress = addressLang(pathname);
  // An address in a language the site does not offer redirects (AddressGate); it decides nothing here.
  const addressed = ofAddress && enabled.includes(ofAddress) ? ofAddress : null;

  const language: Language = toSupportedLanguage(i18n.language) ?? FALLBACK_LANGUAGE;

  // The profile's language (undefined = not loaded yet, null = no logged-in user).
  const [profileLang, setProfileLang] = useState<Language | null | undefined>(undefined);

  useEffect(() => {
    if (!userId) { setProfileLang(null); return; }
    let cancelled = false;
    setProfileLang(undefined);
    supabase
      .from('profiles')
      .select('preferred_language')
      .eq('id', userId)
      .single()
      .then(({ data }) => {
        if (cancelled) return;
        setProfileLang(toSupportedLanguage(data?.preferred_language));
      });
    return () => { cancelled = true; };
  }, [userId]);

  // The address decides, also for a logged-in user. Before the browser paints, so that a page is never
  // shown in the language that was left.
  useLayoutEffect(() => {
    if (!addressed) return;
    rememberTabLanguage(addressed);
    if (i18n.language !== addressed) i18n.changeLanguage(addressed);
  }, [addressed, i18n]);

  // Where the address has no language (src/lib/defaultLanguage.ts): the logged-in profile's language wins; otherwise
  // the order is applied again now that the site's settings are known.
  // A language that has been switched off never counts, not even from the profile or the cookie.
  // Compared against i18n.language, not against closed-over state, so that no response order matters.
  useEffect(() => {
    const offered = enabledKey.split(',');
    if (defaultLoaded) cacheDefaultLanguage(defaultLanguage);
    if (languagesLoaded) cacheEnabledLanguages(offered);
    if (addressed) return;
    if (userId && profileLang === undefined) return; // wait for the profile
    if (profileLang && offered.includes(profileLang)) {
      if (i18n.language !== profileLang) {
        writeLanguageCookie(profileLang);
        i18n.changeLanguage(profileLang);
      }
      return;
    }
    if (!isLoaded) return;
    const next = detectLanguage(offered, defaultLanguage);
    if (i18n.language !== next) i18n.changeLanguage(next);
  }, [isLoaded, defaultLoaded, languagesLoaded, enabledKey, defaultLanguage, profileLang, userId, addressed, i18n]);

  const setLanguage = useCallback(async (lang: Language) => {
    writeLanguageCookie(lang);
    rememberTabLanguage(lang);
    // The same page in the other language. Without `await`: the address changes the texts.
    if (ofAddress) navigate(inLanguage(pathname, lang) + search + hash);
    else await i18n.changeLanguage(lang);
    if (user) {
      setProfileLang(lang);
      await supabase
        .from('profiles')
        .update({ preferred_language: lang })
        .eq('id', user.id);
    }
  }, [i18n, user, ofAddress, navigate, pathname, search, hash]);

  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
}
