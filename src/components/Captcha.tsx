import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { siteConfig } from '@/config/site';
import { StatusMessage } from '@/components/StatusMessage';
import type { AppLanguage } from '@/lib/languages';

// Cloudflare Turnstile for Supabase Auth (Dashboard → Authentication →
// Attack Protection → CAPTCHA). When CAPTCHA is on, Supabase requires a token for
// signup, login and password reset. The freebie form also sends the
// token to claim-campaign-freebie (checked with TURNSTILE_SECRET_KEY). The script is only loaded on
// pages that render the component. Without VITE_TURNSTILE_SITE_KEY nothing is rendered
// and the forms work as usual (CAPTCHA off in Supabase).
const SITE_KEY = siteConfig.turnstileSiteKey;
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export const captchaEnabled = !!SITE_KEY;

interface Turnstile {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}

declare global {
  interface Window { turnstile?: Turnstile }
}

let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_SRC;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { scriptPromise = null; reject(new Error('turnstile load failed')); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

export interface CaptchaHandle {
  /** Tokens are single-use: reset after every call to Supabase. */
  reset: () => void;
}

interface CaptchaProps {
  onToken: (token: string | null) => void;
  language?: AppLanguage;
}

export const Captcha = forwardRef<CaptchaHandle, CaptchaProps>(({ onToken, language }, ref) => {
  const { t } = useTranslation('common');
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    reset: () => {
      onTokenRef.current(null);
      if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
    },
  }));

  useEffect(() => {
    if (!SITE_KEY) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          language: language ?? 'auto',
          theme: document.documentElement.dataset.surface === 'dark' ? 'dark' : 'auto',
          callback: (token: string) => { setFailed(false); onTokenRef.current(token); },
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => { setFailed(true); onTokenRef.current(null); },
        });
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [language]);

  if (!SITE_KEY) return null;

  return (
    <div>
      <div ref={containerRef} className="flex justify-center" />
      {failed && (
        <StatusMessage kind="error" className="text-xs text-center mt-2">
          {t('captchaFailed')}
        </StatusMessage>
      )}
    </div>
  );
});
Captcha.displayName = 'Captcha';
