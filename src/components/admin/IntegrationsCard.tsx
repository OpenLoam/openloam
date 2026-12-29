import { useTranslation } from 'react-i18next';
import { BusinessInfoWarning } from '@/components/admin/BusinessInfoWarning';
import { Badge } from '@/components/ui/badge';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useStripeConnection } from '@/hooks/useStripeConnection';
import { MailProviderChoice } from '@/components/admin/MailProviderChoice';
import { INTEGRATION_LIST, integrationEnvVars, integrationStatus, type IntegrationStatus } from '@/lib/integrations';

const BADGE_CLASS: Record<IntegrationStatus, string> = {
  configured: 'bg-green-100 text-green-800 border-green-200',
  missing: 'bg-amber-100 text-amber-900 border-amber-200',
  server: 'bg-muted text-muted-foreground border-border',
  none: 'bg-muted text-muted-foreground border-border',
};

/**
 * Admin → Connections: status per integration. Only shows the names of
 * variables/secrets, never values. Server secrets (Stripe, email)
 * cannot be read in the browser and are shown as "Checked on the server".
 */
export function IntegrationsCard() {
  const { t } = useTranslation('admin');
  const { discordGuildId, bookingUrl, mailProvider } = useSiteSettings();
  const { state: stripe } = useStripeConnection();

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4" data-testid="integrations-card">
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">{t('integrations.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('integrations.intro')}</p>
      </div>
      <BusinessInfoWarning />
      <ul className="space-y-4">
        {INTEGRATION_LIST.map((i) => {
          const status = integrationStatus(i.id, { discordGuildId, bookingUrl });
          const envVars = integrationEnvVars(i, mailProvider);
          return (
            <li key={i.id} className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-foreground">{t(i.labelKey)}</span>
                <Badge variant="outline" className={BADGE_CLASS[status]} data-status={status}>
                  {t(`integrations.status.${status}`)}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">{t(i.hintKey)}</p>
              {envVars.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t('integrations.variables')}:{' '}
                  {envVars.map((v, n) => (
                    <span key={v}>{n > 0 && ', '}<code className="font-mono">{v}</code></span>
                  ))}
                </p>
              )}
              {i.id === 'mail' && <MailProviderChoice />}
            </li>
          );
        })}
        {stripe.platformConfigured && (
          <li className="space-y-1" data-testid="stripe-platform-row">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-foreground">{t('stripeConnect.integration.label')}</span>
              <Badge
                variant="outline"
                className={stripe.status === 'connected' && stripe.active ? BADGE_CLASS.configured : BADGE_CLASS.missing}
                data-platform-status={stripe.status === 'connected' ? (stripe.active ? 'active' : 'inactive') : 'disconnected'}
              >
                {t(stripe.status === 'connected'
                  ? (stripe.active ? 'stripeConnect.integration.connectedActive' : 'stripeConnect.integration.connectedInactive')
                  : 'stripeConnect.integration.notConnected')}
                {stripe.livemode === false && ` · ${t('stripeConnect.integration.test')}`}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('stripeConnect.integration.hint', { platform: stripe.platformName ?? t('stripeConnect.platformFallback') })}
            </p>
            {!stripe.platformReachable && (
              <p className="text-xs text-amber-900">{t('stripeConnect.integration.unreachable')}</p>
            )}
          </li>
        )}
      </ul>
      <p className="text-xs text-muted-foreground">{t('integrations.serverNote')}</p>
    </div>
  );
}
