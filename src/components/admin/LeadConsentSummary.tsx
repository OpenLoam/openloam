import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { supabase } from '@/integrations/supabase/client';
import { leadConsentStatus, type LeadConsentStatus } from '@/lib/leadConsent';

/**
 * Newsletter consent of a campaign's leads: confirmed, pending (waiting for the link click)
 * and from before double opt-in. Read directly from `campaign_leads` (admin has read access via RLS).
 */
export function LeadConsentSummary({ campaignId }: { campaignId: string }) {
  const { t } = useTranslation('kampanj');
  const { data } = useQuery({
    queryKey: ['admin-campaign-lead-consent', campaignId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('campaign_leads')
        .select('subscribed_to_newsletter, newsletter_requested_at, newsletter_confirmed_at, consent_before_double_optin')
        .eq('campaign_id', campaignId)
        .limit(5000);
      if (error) throw error;
      const counts: Record<LeadConsentStatus, number> = { confirmed: 0, legacy: 0, pending: 0, none: 0 };
      for (const row of data ?? []) counts[leadConsentStatus(row)]++;
      return counts;
    },
  });

  if (!data || data.confirmed + data.legacy + data.pending === 0) return null;
  return (
    <div className="rounded-lg border p-3 text-sm space-y-1">
      <h4 className="font-semibold">{t('admin.leadConsent.title')}</h4>
      <p className="text-xs text-muted-foreground">{t('admin.leadConsent.description')}</p>
      <ul className="text-sm">
        <li>{t('admin.leadConsent.confirmed', { count: data.confirmed })}</li>
        <li>{t('admin.leadConsent.pending', { count: data.pending })}</li>
        <li>{t('admin.leadConsent.legacy', { count: data.legacy })}</li>
      </ul>
    </div>
  );
}
