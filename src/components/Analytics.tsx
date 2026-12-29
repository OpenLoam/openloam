import { useEffect } from 'react';
import { isAnalyticsExcludedPath } from '@/lib/analyticsExclude';
import { CONSENT_ACCEPTED_EVENT, GA_ID, getConsent, removeAnalyticsCookies } from '@/lib/cookieConsent';

function loadGA() {
  if (!GA_ID) return;
  if (isAnalyticsExcludedPath(window.location.pathname)) return;
  if (document.getElementById('ga-script')) return;

  const script = document.createElement('script');
  script.id = 'ga-script';
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(script);

  const inline = document.createElement('script');
  inline.textContent = `
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());
    gtag('config', '${GA_ID}');
  `;
  document.head.appendChild(inline);
}

export function Analytics() {
  useEffect(() => {
    // Load immediately if consent has already been given
    const consent = getConsent();
    if (consent === 'accepted') {
      loadGA();
    } else if (consent === 'declined') {
      // Safety net: clear GA cookies that may remain after consent was withdrawn
      removeAnalyticsCookies();
    }

    // Listen for the accept event from CookieBanner
    const handler = () => loadGA();
    window.addEventListener(CONSENT_ACCEPTED_EVENT, handler);
    return () => window.removeEventListener(CONSENT_ACCEPTED_EVENT, handler);
  }, []);

  return null;
}
