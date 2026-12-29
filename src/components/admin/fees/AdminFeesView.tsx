import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { confirmLeave } from '@/lib/leaveGuard';
import { AlertTriangle, Receipt } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useLanguage } from '@/hooks/useLanguage';
import { useInstructors } from '@/hooks/useInstructors';
import { useInstructorBilling } from '@/hooks/useInstructorBilling';
import { useTeamMode } from '@/hooks/useTeamMode';
import { useCoursePayers } from '@/hooks/useCoursePayers';
import { formatCurrency } from '@/lib/formatDate';
import { coursesWithoutPayer, payersByCourse } from '@/lib/coursePayers';
import { feesByInstructor, type FeeRow } from '@/lib/instructorBilling';
import type { CourseFilter } from '@/lib/feeOverview';
import type { Course } from '@/components/admin/types';
import { InstructorBillingSettings } from '@/components/admin/InstructorBillingSettings';
import { InvoicesTab } from '@/components/admin/InvoicesTab';
import { FeeCoursesPanel } from './FeeCoursesPanel';
import { FeeInstructorsPanel } from './FeeInstructorsPanel';
import { useInstructorFeeOverrides } from './feeOverrides';

type FeesSubTab = 'overview' | 'courses' | 'instructors' | 'settings';

/**
 * The admin's Fees tab, in one place: Overview (amounts per instructor, statements, a warning
 * for courses with instructors but no payer), Courses (instructors and payers per course, link and
 * tick payers), Instructors (own price, courses, amounts) and Settings (standard fee). The tab can also
 * be open with the module or team mode off, while something is unsettled.
 */
export function AdminFeesView({ courses, fees, onGoToModules }: {
  courses: Course[]; fees: FeeRow[]; onGoToModules: () => void;
}) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { billing, isLoaded } = useInstructorBilling();
  const { enabled: teamMode, isLoaded: teamModeLoaded } = useTeamMode();
  const { data: instructorData } = useInstructors(true);
  const { data: overrides = [] } = useInstructorFeeOverrides(true);
  const payers = useCoursePayers(true);
  const [tab, setTab] = useState<FeesSubTab>('overview');
  const [courseFilter, setCourseFilter] = useState<CourseFilter>('withInstructors');

  const currency = billing.currency;
  const money = (cents: number) => formatCurrency(cents, currency, language);
  const bucket = (count: number, cents: number) => t('fees.bucket', { count, amount: money(cents) });

  const instructors = instructorData?.instructors ?? [];
  const links = instructorData?.links ?? [];
  const payerMap = useMemo(() => payersByCourse(payers.rows), [payers.rows]);
  const groups = feesByInstructor(fees, currency, billing.creditDays);
  const summaries = new Map(groups.map((g) => [g.instructorId, g.summary]));
  const nameById = new Map(instructors.map((p) => [p.id, p.name || p.email || p.id]));
  const withoutPayer = billing.enabled && payers.available
    ? coursesWithoutPayer(courses.map((c) => c.id), links, payerMap).length
    : 0;

  const openCourses = (filter: CourseFilter) => { setCourseFilter(filter); setTab('courses'); };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-semibold flex items-center gap-2"><Receipt className="w-5 h-5" />{t('fees.title')}</h2>
        <p className="text-sm text-muted-foreground">{t('fees.adminIntro', { days: billing.creditDays })}</p>
      </div>
      {isLoaded && (!billing.enabled || (teamModeLoaded && !teamMode)) && (
        <p className="text-sm text-amber-800">
          {t(billing.enabled ? 'fees.teamModeOffNote' : 'fees.disabledNote')}{' '}
          <button type="button" className="underline underline-offset-2" onClick={onGoToModules}>{t('fees.goToModules')}</button>
        </p>
      )}

      <Tabs value={tab} onValueChange={(v) => confirmLeave(() => setTab(v as FeesSubTab))}>
        <TabsList>
          <TabsTrigger value="overview">{t('fees.tabs.overview')}</TabsTrigger>
          <TabsTrigger value="courses">{t('fees.tabs.courses')}</TabsTrigger>
          <TabsTrigger value="instructors">{t('fees.tabs.instructors')}</TabsTrigger>
          <TabsTrigger value="settings">{t('fees.tabs.settings')}</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          {withoutPayer > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{t('fees.noPayerWarning', { count: withoutPayer })}</span>
              <Button size="sm" variant="outline" onClick={() => openCourses('noPayer')}>{t('fees.showNoPayer')}</Button>
            </div>
          )}
          {groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('fees.emptyAdmin')}</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">{t('fees.col.instructor')}</th>
                    <th className="px-3 py-2 font-medium">{t('fees.col.billable')}</th>
                    <th className="px-3 py-2 font-medium">{t('fees.col.waiting')}</th>
                    <th className="px-3 py-2 font-medium">{t('fees.col.billed')}</th>
                    <th className="px-3 py-2 font-medium">{t('fees.col.paid')}</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map(({ instructorId, summary: s }) => (
                    <tr key={instructorId ?? 'none'} className="border-t border-border">
                      <td className="px-3 py-2">{instructorId ? nameById.get(instructorId) ?? instructorId : t('fees.deletedInstructor')}</td>
                      <td className="px-3 py-2">{bucket(s.billable.count, s.billable.cents)}</td>
                      <td className="px-3 py-2">{bucket(s.waiting.count, s.waiting.cents)}</td>
                      <td className="px-3 py-2">{bucket(s.billed.count, s.billed.cents)}</td>
                      <td className="px-3 py-2">{bucket(s.paid.count, s.paid.cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <section className="space-y-2 pt-2">
            <h3 className="font-semibold">{t('fees.statements')}</h3>
            <InvoicesTab only="instructorFees" />
          </section>
        </TabsContent>

        <TabsContent value="courses">
          <FeeCoursesPanel
            key={courseFilter}
            courses={courses}
            instructors={instructors}
            links={links}
            payers={payerMap}
            payersAvailable={payers.available}
            overrides={overrides}
            standardCents={billing.feeCents}
            money={money}
            billingEnabled={billing.enabled}
            initialFilter={courseFilter}
          />
        </TabsContent>

        <TabsContent value="instructors">
          <FeeInstructorsPanel
            overrides={overrides}
            courses={courses}
            links={links}
            payers={payerMap}
            standardCents={billing.feeCents}
            currency={currency}
            summaries={summaries}
            money={money}
            onOpenCourses={() => openCourses('all')}
          />
        </TabsContent>

        <TabsContent value="settings">
          <div className="max-w-lg"><InstructorBillingSettings onGoToModules={onGoToModules} /></div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
