import { useLayoutEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Navbar } from '@/components/Navbar';
import { Button } from '@/components/ui/button';
import { Loader2, MailCheck, TriangleAlert } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { parseConfirmParams, type ConfirmParams } from '@/lib/authConfirm';
import { PageTitle } from '@/components/PageTitle';

// The token is removed from the address bar immediately (history, Analytics, Referer). If the page is then remounted,
// e.g. when the lock state has finished loading, it is no longer in the address. Therefore the parameters are saved in
// sessionStorage until verification has succeeded. Tab closed ⇒ gone.
const STORAGE_KEY = 'auth_confirm_params';

function readParams(): ConfirmParams | null {
  const fromUrl = parseConfirmParams(window.location.search);
  try {
    if (fromUrl) {
      sessionStorage.setItem(STORAGE_KEY, window.location.search);
      return fromUrl;
    }
    const saved = sessionStorage.getItem(STORAGE_KEY);
    return saved ? parseConfirmParams(saved) : null;
  } catch {
    return fromUrl; // sessionStorage disabled (private mode in some browsers)
  }
}

function forgetParams() {
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

/**
 * Landing page for links in the Auth emails (/auth/confirm?token_hash=…&type=…&next=…).
 * verifyOtp only runs when the visitor clicks the button, so that a link scanner
 * that merely fetches the page does not consume the single-use token.
 */
export default function AuthConfirm() {
  const { t } = useTranslation('authconfirm');
  const navigate = useNavigate();
  // Read the parameters once and hide the token from the address bar (history, Analytics, Referer).
  const [params] = useState(readParams);
  useLayoutEffect(() => {
    window.history.replaceState(window.history.state, '', '/auth/confirm');
  }, []);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleConfirm = async () => {
    if (!params) return;
    setLoading(true);
    const { error } = await supabase.auth.verifyOtp({ token_hash: params.tokenHash, type: params.type });
    if (error) {
      setLoading(false);
      setFailed(true);
      return;
    }
    forgetParams();
    navigate(params.next, { replace: true });
  };

  const type = params?.type ?? 'signup';
  const isRecovery = type === 'recovery';

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t(params && !failed ? `${type}.title` : 'error.title')} />
      <Navbar />
      <main className="flex items-center justify-center py-16 px-4">
        <div className="w-full max-w-md bg-card border border-border rounded-xl p-8 card-shadow text-center">
          {params && !failed ? (
            <>
              <div className="w-12 h-12 rounded-full bg-accent flex items-center justify-center mx-auto mb-4">
                <MailCheck className="w-6 h-6" aria-hidden="true" />
              </div>
              <h1 className="font-display text-2xl font-bold mb-2">{t(`${type}.title`)}</h1>
              <p className="text-muted-foreground mb-6">{t(`${type}.desc`)}</p>
              <Button onClick={handleConfirm} disabled={loading} className="w-full">
                {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
                {t(`${type}.button`)}
              </Button>
            </>
          ) : (
            <div role="alert">
              <div className="w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-4">
                <TriangleAlert className="w-6 h-6 text-destructive" aria-hidden="true" />
              </div>
              <h1 className="font-display text-2xl font-bold mb-2">{t('error.title')}</h1>
              <p className="text-muted-foreground mb-2">{t('error.desc')}</p>
              <p className="text-muted-foreground mb-6">
                {t(isRecovery ? 'error.hintRecovery' : 'error.hint')}
              </p>
              <div className="flex flex-col gap-2">
                {isRecovery ? (
                  <Button asChild>
                    <Link to="/glomt-losenord">{t('error.newReset')}</Link>
                  </Button>
                ) : (
                  <>
                    <Button asChild>
                      <Link to="/login">{t('error.login')}</Link>
                    </Button>
                    <Button asChild variant="outline">
                      <Link to="/signup">{t('error.signupAgain')}</Link>
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
