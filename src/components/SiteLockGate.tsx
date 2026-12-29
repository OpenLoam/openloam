import { ReactNode, useEffect, useState } from 'react';
import { PoweredBy } from '@/components/PoweredBy';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useTranslation } from 'react-i18next';
import { Eye, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useSiteLock } from '@/hooks/useSiteLock';
import { useSiteName } from '@/hooks/useSiteName';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import {
  PREVIEW_TOKEN_STORAGE_KEY, findValidPreview, isPathAllowedWhileLocked,
  readStorage, writeStorage, type SiteLock,
} from '@/lib/siteLock';

/**
 * Wraps all routes. When locked mode is on, visitors only see the temporary
 * start page; other addresses are redirected to `/`. Admins, instructors (so they
 * can reach their courses) and anyone who has opened a valid preview link see the site as
 * usual (with a banner).
 */
export function SiteLockGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { canManageCourses, loading: authLoading } = useAuth();
  const { lock, cachedEnabled } = useSiteLock();
  const preview = useStoredPreview(lock);

  // All branches that show the page have the same structure (banner slot + children), so the page is not
  // remounted when the lock state has finished loading. A remount would lose e.g. the /auth/confirm token,
  // which has already been removed from the address bar.
  const page = (banner: boolean) => (
    <>
      {banner ? <PreviewBanner isAdmin={canManageCourses} /> : null}
      {children}
    </>
  );

  // Unknown state (first visit) or last known as locked ⇒ wait for fresh
  // data instead of flashing content.
  if (!lock) return cachedEnabled === false ? page(false) : null;
  if (!lock.enabled || isPathAllowedWhileLocked(pathname)) {
    return page(lock.enabled && (canManageCourses || preview.valid));
  }
  if (authLoading || preview.checking) return null;
  if (canManageCourses || preview.valid) return page(true);
  if (pathname !== '/') return <Navigate to="/" replace />;
  return <TemporaryStartPage lock={lock} />;
}

/** Validates the token in localStorage against the lock's hashed preview links. */
function useStoredPreview(lock: SiteLock | null) {
  const [state, setState] = useState({ checking: true, valid: false });
  useEffect(() => {
    if (!lock?.enabled) { setState({ checking: false, valid: false }); return; }
    let cancelled = false;
    const token = readStorage(PREVIEW_TOKEN_STORAGE_KEY);
    findValidPreview(lock, token).then((match) => {
      if (cancelled) return;
      if (token && !match) writeStorage(PREVIEW_TOKEN_STORAGE_KEY, null); // expired/removed
      setState({ checking: false, valid: !!match });
    });
    return () => { cancelled = true; };
  }, [lock]);
  return state;
}

function PreviewBanner({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useTranslation('common');
  const exit = () => {
    writeStorage(PREVIEW_TOKEN_STORAGE_KEY, null);
    window.location.assign('/');
  };
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[100] flex items-center gap-2 rounded-full bg-foreground text-background text-xs font-medium pl-3 pr-1.5 py-1.5 shadow-lg">
      <Eye className="w-3.5 h-3.5 shrink-0" />
      <span>{t('siteLock.previewBanner')}</span>
      {!isAdmin && (
        <button aria-label={t('siteLock.exitPreview')} onClick={exit} title={t('siteLock.exitPreview')}
          className="ml-1 rounded-full p-1 hover:bg-background/20 transition-colors">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

function TemporaryStartPage({ lock }: { lock: SiteLock }) {
  const { t } = useTranslation('common');
  const message = lock.message ?? t('siteLock.defaultMessage');
  const settings = useSiteSettings();
  const { siteName } = useSiteName();
  return (
    <main className="min-h-screen bg-background flex flex-col items-center justify-center px-6 py-16 text-center">
      <Helmet>
        <title>{siteName}</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      {settings.logoUrl && (
        <img src={settings.logoUrl} alt={siteName} className="h-[60px] w-auto mb-10" />
      )}
      <h1 className="font-display text-3xl md:text-5xl leading-tight text-foreground max-w-2xl">
        {lock.title ?? t('siteLock.defaultTitle')}
      </h1>
      {message && (
        <p className="mt-6 text-lg text-muted-foreground max-w-xl whitespace-pre-line">{message}</p>
      )}
      {settings.contactEmail && (
        <a href={`mailto:${settings.contactEmail}`}
          className="mt-10 text-sm text-muted-foreground hover:text-foreground underline underline-offset-4 transition-colors">
          {settings.contactEmail}
        </a>
      )}
      <PoweredBy className="mt-10" />
    </main>
  );
}

/**
 * `/forhandsvisning/:token` — saves the token and reloads the start page.
 * The gate then decides whether the token is valid (the token does not stay in the address bar).
 */
export function PreviewEntry() {
  const { token } = useParams();
  useEffect(() => {
    if (token) writeStorage(PREVIEW_TOKEN_STORAGE_KEY, token);
    // Full reload so the gate validates the new token from scratch.
    window.location.replace('/');
  }, [token]);
  return null;
}
