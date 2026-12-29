import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, FlaskConical, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useLanguage } from '@/hooks/useLanguage';
import { STRIPE_CONNECTION_QUERY_KEY, invokeStripeConnect, useStripeConnection, type ConnectAction } from '@/hooks/useStripeConnection';
import { usePendingPlatformPayments } from '@/hooks/usePendingPlatformPayments';
import { localeFor } from '@/lib/formatDate';
import { isSafeAuthorizeUrl, parseStripeReturn, type StripeReturnResult } from '@/lib/stripeConnection';

const KNOWN_ERRORS = ['already_connected', 'not_connected', 'platform_unavailable'];

/**
 * Admin → Settings: connect the site's Stripe account via a platform (Stripe Connect, stage 7).
 * Only shown when the installation is configured against a platform (plan 3.7). The platform's
 * fee model is shown before connecting, test mode is clearly marked and disconnecting warns about
 * pending payments (plan 3.6).
 */
export function StripeConnectSettings() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const { state } = useStripeConnection();
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [needsForce, setNeedsForce] = useState(false);
  const [returned, setReturned] = useState<StripeReturnResult | null>(() =>
    typeof window === 'undefined' ? null : parseStripeReturn(window.location.search));

  const accountId = state.platformConfigured ? state.accountId : null;
  const { data: pending } = usePendingPlatformPayments(accountId, confirmOpen);

  // After return from the platform: fetch the new status and remove the parameter from the address.
  useEffect(() => {
    if (!returned) return;
    void queryClient.invalidateQueries({ queryKey: STRIPE_CONNECTION_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ['site-settings'] }); // public flag
    const url = new URL(window.location.href);
    url.searchParams.delete('stripe');
    window.history.replaceState(window.history.state, '', url.toString()); // the router's own state is kept
  }, [returned, queryClient]);

  if (!state.platformConfigured) return null;

  const platform = state.platformName ?? t('stripeConnect.platformFallback');
  const connected = state.status === 'connected';
  const isTest = connected && state.livemode === false;
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: STRIPE_CONNECTION_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: ['site-settings'] }), // public flag
  ]);
  const fail = (code: string) =>
    toast.error(t(`stripeConnect.errors.${KNOWN_ERRORS.includes(code) ? code : 'unknown'}`));

  const run = async (body: ConnectAction): Promise<boolean> => {
    setBusy(true);
    const res = await invokeStripeConnect(body);
    setBusy(false);
    if (!res.ok) {
      fail(res.code);
      if (res.code === 'already_connected' || res.code === 'not_connected') void refresh();
      return false;
    }
    await refresh();
    return true;
  };

  const start = async (mode: 'live' | 'test') => {
    setBusy(true);
    const res = await invokeStripeConnect<{ authorize_url?: unknown }>({ action: 'start', mode });
    if (!res.ok) { setBusy(false); fail(res.code); if (res.code === 'already_connected') void refresh(); return; }
    const url = res.data.authorize_url;
    if (!isSafeAuthorizeUrl(url)) { setBusy(false); fail('unknown'); return; }
    // Leaving the page; busy stays on until the browser has navigated.
    window.location.assign(url);
  };

  const disconnect = async (force: boolean) => {
    setBusy(true);
    const res = await invokeStripeConnect({ action: 'disconnect', ...(force ? { force: true } : {}) });
    setBusy(false);
    if (!res.ok) {
      if (res.code === 'platform_unavailable' && !force) { setNeedsForce(true); return; }
      fail(res.code);
      return;
    }
    setConfirmOpen(false);
    setNeedsForce(false);
    await refresh();
  };

  const closeDialog = (open: boolean) => { if (!open) { setConfirmOpen(false); setNeedsForce(false); } };

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4" data-testid="stripe-connect-card">
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">{t('stripeConnect.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('stripeConnect.intro', { platform })}</p>
      </div>

      {returned && (
        <div
          role="status"
          className={`rounded-lg border p-3 text-sm ${returned === 'connected' ? 'border-green-200 bg-green-50 text-green-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
          data-testid="stripe-return-message"
        >
          {t(`stripeConnect.return.${returned}`)}
          <button type="button" className="ml-2 underline" onClick={() => setReturned(null)}>×</button>
        </div>
      )}

      {isTest && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-amber-900 flex items-start gap-2" data-testid="stripe-test-banner">
          <FlaskConical className="w-4 h-4 mt-0.5 shrink-0" />
          {t('stripeConnect.testBanner')}
        </div>
      )}

      <div className="space-y-1" data-testid="stripe-fee">
        <p className="text-sm font-medium text-foreground">{t('stripeConnect.feeTitle')}</p>
        <p className="text-sm text-muted-foreground">{state.applicationFee ?? t('stripeConnect.feeUnknown')}</p>
      </div>

      {!state.platformReachable && (
        <p className="text-sm text-amber-900 flex items-start gap-2" role="alert">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          {t('stripeConnect.platformUnreachable')}
        </p>
      )}

      {!connected ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('stripeConnect.notConnected')}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => start('live')} disabled={busy}>
              {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
              {t('stripeConnect.connectLive')}
            </Button>
            <Button variant="outline" onClick={() => start('test')} disabled={busy}>
              {t('stripeConnect.connectTest')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('stripeConnect.connectTestHint')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-foreground">{t('stripeConnect.account')}: <code className="font-mono">{state.accountId}</code></span>
            <Badge variant="outline" data-testid="stripe-mode" data-mode={isTest ? 'test' : 'live'}
              className={isTest ? 'bg-amber-100 text-amber-900 border-amber-300' : 'bg-green-100 text-green-800 border-green-200'}>
              {t(isTest ? 'stripeConnect.modeTest' : 'stripeConnect.modeLive')}
            </Badge>
            <Badge variant="outline" data-testid="stripe-active" data-active={state.active}
              className={state.active ? 'bg-green-100 text-green-800 border-green-200' : 'bg-muted text-muted-foreground border-border'}>
              {t(state.active ? 'stripeConnect.stateActive' : 'stripeConnect.stateInactive')}
            </Badge>
          </div>
          {state.connectedAt && !Number.isNaN(new Date(state.connectedAt).getTime()) && (
            <p className="text-xs text-muted-foreground">
              {t('stripeConnect.connectedAt', {
                date: new Date(state.connectedAt).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'long', year: 'numeric' }),
              })}
            </p>
          )}
          {state.chargesEnabled === false && (
            <p className="text-sm text-amber-900 flex items-start gap-2" role="alert" data-testid="stripe-charges-warning">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              {t('stripeConnect.chargesDisabled')}
            </p>
          )}
          {!state.active && <p className="text-sm text-muted-foreground">{t('stripeConnect.inactiveInfo')}</p>}
          <div className="flex flex-wrap gap-2">
            {state.active ? (
              <Button variant="outline" onClick={() => run({ action: 'deactivate' })} disabled={busy}>{t('stripeConnect.deactivate')}</Button>
            ) : (
              <Button onClick={() => run({ action: 'activate' })} disabled={busy}>{t('stripeConnect.activate')}</Button>
            )}
            <Button variant="outline" onClick={() => setConfirmOpen(true)} disabled={busy}>{t('stripeConnect.disconnect')}</Button>
          </div>
        </div>
      )}

      <Dialog open={confirmOpen} onOpenChange={closeDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('stripeConnect.disconnectTitle')}</DialogTitle>
            <DialogDescription>{t('stripeConnect.disconnectBody')}</DialogDescription>
          </DialogHeader>
          {typeof pending === 'number' && pending > 0 && (
            <p className="text-sm text-amber-900 rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-start gap-2" role="alert" data-testid="stripe-pending-warning">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              {t('stripeConnect.pendingWarning', { count: pending })}
            </p>
          )}
          {needsForce && (
            <p className="text-sm text-amber-900 rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-start gap-2" role="alert" data-testid="stripe-force-warning">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              {t('stripeConnect.forceWarning')}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => closeDialog(false)} disabled={busy}>{t('stripeConnect.cancel')}</Button>
            {needsForce ? (
              <Button variant="destructive" onClick={() => disconnect(true)} disabled={busy}>{t('stripeConnect.disconnectForce')}</Button>
            ) : (
              <Button variant="destructive" onClick={() => disconnect(false)} disabled={busy}>
                {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                {t('stripeConnect.disconnectConfirm')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
