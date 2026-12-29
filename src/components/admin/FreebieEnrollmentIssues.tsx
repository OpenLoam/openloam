import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { SEAT_MISSING_STATUSES, parseFreebieEnrollmentStatus } from '@/lib/freebieEnrollment';

interface IssueRow {
  id: string;
  email: string;
  name: string | null;
  created_at: string;
  freebie_enrollment_status: string | null;
}

/**
 * Leads in a campaign with a course freebie who have an account but did not get a course seat:
 * all cohorts full, no cohort, or an error. Read directly from `campaign_leads`
 * (admin has read access via RLS). Shown under Resultat in the campaign dialog.
 */
export function FreebieEnrollmentIssues({ campaignId }: { campaignId: string }) {
  const { t } = useTranslation('kampanj');
  const { language } = useLanguage();
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-campaign-freebie-issues', campaignId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('campaign_leads')
        .select('id, email, name, created_at, freebie_enrollment_status')
        .eq('campaign_id', campaignId)
        .in('freebie_enrollment_status', [...SEAT_MISSING_STATUSES])
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as IssueRow[];
    },
  });

  if (isLoading) {
    return <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  }
  if (error) {
    return <p className="text-sm text-destructive">{t('admin.freebieIssues.loadFailed')}</p>;
  }
  if (!data?.length) {
    return <p className="text-sm text-muted-foreground">{t('admin.freebieIssues.none')}</p>;
  }

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-3">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-800 mt-0.5 shrink-0" />
        <div>
          <h4 className="text-sm font-semibold text-amber-900">{t('admin.freebieIssues.title', { count: data.length })}</h4>
          <p className="text-xs text-amber-800">{t('admin.freebieIssues.description')}</p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-amber-900">
              <th className="py-1 pr-3 font-medium">{t('admin.freebieIssues.columns.email')}</th>
              <th className="py-1 pr-3 font-medium">{t('admin.freebieIssues.columns.reason')}</th>
              <th className="py-1 font-medium">{t('admin.freebieIssues.columns.date')}</th>
            </tr>
          </thead>
          <tbody>
            {data.map(row => {
              const status = parseFreebieEnrollmentStatus(row.freebie_enrollment_status) ?? 'failed';
              return (
                <tr key={row.id} className="border-t border-amber-200">
                  <td className="py-1 pr-3 break-all">{row.name ? `${row.name} <${row.email}>` : row.email}</td>
                  <td className="py-1 pr-3">{t(`admin.freebieIssues.reasons.${status}`)}</td>
                  <td className="py-1 whitespace-nowrap">{new Date(row.created_at).toLocaleDateString(localeFor(language))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
