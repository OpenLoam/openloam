import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { GA_ID, getConsent, setConsent, OPEN_SETTINGS_EVENT } from '@/lib/cookieConsent';

export function CookieBanner() {
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!getConsent()) setVisible(true);
    // The footer's "Cookie settings" reopens the banner
    const open = () => setVisible(true);
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, []);

  // The banner only covers Google Analytics: without VITE_GA_ID there is nothing to consent to.
  if (!GA_ID || !visible) return null;

  const choose = (value: 'accepted' | 'declined') => {
    setVisible(false);
    setConsent(value);
  };

  const current = getConsent();

  return (
    <div className="fixed bottom-0 inset-x-0 z-40 bg-card border-t border-border p-4 shadow-lg animate-fade-in">
      <div className="container mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-sm">
        <p className="text-muted-foreground">
          {t('cookieBanner.text')}{' '}
          {current && t(current === 'accepted' ? 'cookieBanner.currentAccepted' : 'cookieBanner.currentDeclined')}{' '}
          <Link to={route('privacy', language)} className="underline hover:text-foreground transition-colors">
            {t('cookieBanner.readMore')}
          </Link>
        </p>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={() => choose('declined')}>
            {t('cookieBanner.decline')}
          </Button>
          <Button size="sm" onClick={() => choose('accepted')}>
            {t('cookieBanner.accept')}
          </Button>
        </div>
      </div>
    </div>
  );
}
