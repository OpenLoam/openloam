import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { lookupRedirect } from '@/lib/blogRedirects';
import { detectLanguage } from '@/lib/defaultLanguage';
import { looksLikeLegacyPath } from '@/lib/redirectPath';
import { route } from '@/lib/routes';

/**
 * `/` sends the visitor to the start page in their language, once the site's languages are known.
 * WordPress links such as `/?p=123` land here too: they are looked up first. Middleware gives a 301 for them on
 * the server; this is the browser fallback.
 */
export function HomeRedirect() {
  const { pathname, search, hash } = useLocation();
  const { enabled, isSettled } = useLanguages();
  const { defaultLanguage, isLoaded, isSettled: defaultSettled } = useDefaultLanguage();
  const legacy = looksLikeLegacyPath(pathname, search);
  const [found, setFound] = useState<string | null | undefined>(legacy ? undefined : null);

  useEffect(() => {
    if (!legacy) { setFound(null); return; }
    let cancelled = false;
    lookupRedirect(`${pathname}${search}`).catch(() => null).then((to) => { if (!cancelled) setFound(to); });
    return () => { cancelled = true; };
  }, [legacy, pathname, search]);

  if (found) return <Navigate to={found} replace />;
  if (found === undefined || !isSettled || !defaultSettled) return <div className="min-h-screen" aria-busy="true" />;
  // Read here and not from the context, which gets the settings in an effect after this one.
  const language = detectLanguage(enabled, isLoaded ? defaultLanguage : null);
  return <Navigate to={{ pathname: route('home', language), search, hash }} replace />;
}
