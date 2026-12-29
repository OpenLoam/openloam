import { useLocation, useNavigate, Link } from "react-router-dom";
import { PoweredBy } from '@/components/PoweredBy';
import { useEffect, useState } from "react";
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { lookupRedirect } from '@/lib/blogRedirects';
import { normalizeRedirectPath } from '@/lib/redirectPath';
import { PageTitle } from '@/components/PageTitle';

const NotFound = () => {
  const location = useLocation();
  const { t } = useTranslation('notfound');
  const { language } = useLanguage();
  const navigate = useNavigate();
  const target = `${location.pathname}${location.search}`;
  // Old addresses: look up a redirect before showing the 404.
  const [checking, setChecking] = useState(() => normalizeRedirectPath(target) !== null);

  useEffect(() => {
    let cancelled = false;
    if (normalizeRedirectPath(target) === null) {
      setChecking(false);
      console.error("404 Error: User attempted to access non-existent route:", location.pathname);
      return;
    }
    setChecking(true);
    lookupRedirect(target).then((to) => {
      if (cancelled) return;
      if (to) {
        navigate(to, { replace: true });
        return;
      }
      setChecking(false);
      console.error("404 Error: User attempted to access non-existent route:", location.pathname);
    });
    return () => {
      cancelled = true;
    };
  }, [target, location.pathname, navigate]);

  if (checking) return <div className="min-h-screen bg-muted" aria-busy="true" />;

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted">
      <PageTitle title={t('heading')} />
      <main className="text-center">
        <h1 className="mb-4 text-4xl font-bold">{t('heading')}</h1>
        <p className="mb-4 text-xl text-muted-foreground">{t('desc')}</p>
        <Link to={route('home', language)} className="text-primary underline hover:text-primary/90">
          {t('backHome')}
        </Link>
        <PoweredBy className="mt-8" />
      </main>
    </div>
  );
};

export default NotFound;
