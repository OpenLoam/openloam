import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { detectLanguage } from '@/lib/defaultLanguage';
import { addressLang, currentPath, inLanguage, uninstalledLanguagePath } from '@/lib/routes';

/**
 * Wraps `<Routes>`: redirects addresses that are not used any more.
 * - Old ones without a language: `/kurser/x` ⇒ `/sv/courses/x`. The server does the same with a 301 (middleware.ts);
 *   this is for links inside the app.
 * - A language that the site does not offer, or that has been uninstalled ⇒ the same page in one it does offer.
 */
export function AddressGate({ children }: { children: ReactNode }) {
  const { pathname, search, hash } = useLocation();
  const { enabled, isLoaded } = useLanguages();
  const { defaultLanguage, isLoaded: defaultLoaded, isSettled } = useDefaultLanguage();

  const to = (path: string) => <Navigate to={{ pathname: path, search, hash }} replace />;

  const current = currentPath(pathname);
  if (current !== pathname) return to(current);

  const lang = addressLang(pathname);
  const uninstalled = lang ? null : uninstalledLanguagePath(pathname);
  if (uninstalled || (lang && isLoaded && !enabled.includes(lang))) {
    if (!isLoaded || !isSettled) return null;
    const offered = detectLanguage(enabled, defaultLoaded ? defaultLanguage : null);
    return to(uninstalled ? inLanguage(`/en${uninstalled}`, offered) : inLanguage(pathname, offered));
  }
  return <>{children}</>;
}
