import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { readFunctionError } from '@/lib/functionError';
import { FEE_QUERY_KEYS, safeCheckoutUrl } from '@/lib/instructorBilling';
import { Button } from '@/components/ui/button';

type Action = 'resume' | 'cancel';

const KNOWN_ERRORS = [
  'checkout_in_progress', 'stripe_unavailable', 'stripe_key_rejected', 'payment_status_unknown', 'resume_not_supported', 'payment_not_recorded',
] as const;

/**
 * A card payment that was left halfway: continue on Stripe's page or cancel, so that the fees can be put
 * in a new statement. The server asks Stripe for the real status first, so either button also settles a payment
 * that has already gone through or expired without the webhook having told us.
 */
export function UnfinishedPayment({ statementId, date, canResume, onSettled }: {
  statementId: string;
  /** Tells the buttons of several statements apart for screen readers. */
  date: string;
  /** False when the payment went through a platform: its status and address can't be read. */
  canResume: boolean;
  /** The buttons are about to disappear: the caller moves the focus. */
  onSettled: () => void;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState('');

  // Back from Stripe with the browser's Back button: the page can come back as it was left, with busy buttons and
  // an old status.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(null);
      void Promise.all(FEE_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [queryClient]);

  async function run(action: Action) {
    if (busy) return;
    setBusy(action);
    setError('');
    let leaving = false;
    try {
      const { data, error: failed } = await supabase.functions.invoke('create-instructor-statement', { body: { action, statementId } });
      if (failed) {
        const { code } = await readFunctionError(failed);
        setError(t(`fees.unfinished.errors.${(KNOWN_ERRORS as readonly string[]).includes(code) ? code : 'generic'}`));
        return;
      }
      const { outcome, url } = (data ?? {}) as { outcome?: string; url?: unknown };
      if (outcome === 'open') {
        const address = safeCheckoutUrl(url);
        if (!address) return setError(t('fees.unfinished.errors.generic'));
        leaving = true; // the button keeps spinning until the page changes
        window.location.assign(address);
        return;
      }
      if (outcome === 'processing') {
        toast(t('fees.unfinished.processing'));
        return;
      }
      if (outcome === 'paid') toast.success(t('fees.unfinished.paid'));
      else if (outcome === 'not_found') toast.warning(t('fees.unfinished.notFound'), { duration: 20_000 });
      else if (outcome === 'released') toast(t(action === 'cancel' ? 'fees.unfinished.cancelled' : 'fees.unfinished.expired'));
      else return setError(t('fees.unfinished.errors.generic'));
      onSettled();
      await Promise.all(FEE_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    } catch {
      setError(t('fees.unfinished.errors.generic'));
    } finally {
      if (!leaving) setBusy(null);
    }
  }

  const button = (action: Action) => (
    <Button
      size="sm"
      variant={action === 'resume' ? 'default' : 'outline'}
      disabled={busy !== null}
      onClick={() => void run(action)}
      aria-label={t(`fees.unfinished.${action}Label`, { date })}
    >
      {busy === action && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
      {t(`fees.unfinished.${action}`)}
    </Button>
  );

  return (
    <div className="w-full space-y-2">
      <p className="text-xs text-muted-foreground">{t(canResume ? 'fees.unfinished.hint' : 'fees.unfinished.hintCancelOnly')}</p>
      <div className="flex flex-wrap gap-2">
        {canResume && button('resume')}
        {button('cancel')}
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </div>
  );
}
