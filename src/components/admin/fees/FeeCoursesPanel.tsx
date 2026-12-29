import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { CourseInstructorsSection } from '@/components/admin/courses/CourseInstructorsSection';
import type { InstructorLink, InstructorProfile } from '@/hooks/useInstructors';
import type { InstructorFeeRow } from './feeOverrides';
import { buildCourseFeeRows, filterCourseFeeRows, instructorLabel, type CourseFilter, type OverviewCourse } from '@/lib/feeOverview';

const EMPTY: ReadonlySet<string> = new Set();

/**
 * Fees → Courses: every course with its instructors and payers. "Edit" opens the same
 * section as Courses → Instructors (link/unlink instructors, tick payers), so both places write the
 * same way. Payers can only be chosen once the payer table exists (`payersAvailable`).
 */
export function FeeCoursesPanel({
  courses, instructors, links, payers, payersAvailable, overrides, standardCents, money, billingEnabled, initialFilter,
}: {
  courses: OverviewCourse[];
  instructors: InstructorProfile[];
  links: InstructorLink[];
  payers: Map<string, ReadonlySet<string>>;
  payersAvailable: boolean;
  overrides: InstructorFeeRow[];
  standardCents: number;
  money: (cents: number) => string;
  billingEnabled: boolean;
  initialFilter: CourseFilter;
}) {
  const { t } = useTranslation('admin');
  const [filter, setFilter] = useState<CourseFilter>(initialFilter);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const names = useMemo(() => new Map(instructors.map((p) => [p.id, instructorLabel(p)])), [instructors]);
  const rows = useMemo(
    () => filterCourseFeeRows(buildCourseFeeRows(courses, links, payers, overrides, standardCents), filter, query),
    [courses, links, payers, overrides, standardCents, filter, query],
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('fees.courses.intro')}</p>
      {!payersAvailable && <p className="text-sm text-amber-800">{t('fees.courses.migrationMissing')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-56 h-9"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('fees.courses.search')}
          aria-label={t('fees.courses.search')}
        />
        <select
          className="h-9 border border-input rounded-lg px-2.5 text-sm bg-card text-foreground"
          value={filter}
          onChange={(e) => setFilter(e.target.value as CourseFilter)}
          aria-label={t('fees.courses.filter')}
        >
          <option value="all">{t('fees.courses.filterAll')}</option>
          <option value="withInstructors">{t('fees.courses.filterWith')}</option>
          <option value="noPayer">{t('fees.courses.filterNoPayer')}</option>
        </select>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('fees.courses.empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('fees.courses.col.course')}</th>
                <th className="px-3 py-2 font-medium">{t('fees.courses.col.instructors')}</th>
                <th className="px-3 py-2 font-medium">{t('fees.courses.col.payers')}</th>
                <th className="px-3 py-2 font-medium text-right">{t('fees.courses.col.participants')}</th>
                <th className="px-3 py-2"><span className="sr-only">{t('fees.courses.edit')}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const expanded = open === r.courseId;
                return (
                  <Fragment key={r.courseId}>
                    <tr className="border-t border-border align-top">
                      <td className="px-3 py-2 font-medium">{r.title}</td>
                      <td className="px-3 py-2">
                        {r.instructorIds.length === 0
                          ? <span className="text-muted-foreground">{t('fees.courses.noInstructors')}</span>
                          : r.instructorIds.map((id) => names.get(id) ?? id).join(', ')}
                      </td>
                      <td className="px-3 py-2">
                        {r.payers.length > 0 ? (
                          <ul className="space-y-0.5">
                            {r.payers.map((p) => (
                              <li key={p.id}>
                                {names.get(p.id) ?? p.id}
                                <span className="text-muted-foreground"> · {p.feeCents > 0 ? money(p.feeCents) : t('fees.courses.noFee')}</span>
                              </li>
                            ))}
                          </ul>
                        ) : r.noPayer && billingEnabled ? (
                          <span className="inline-flex items-center gap-1 text-amber-800">
                            <AlertTriangle className="w-3.5 h-3.5" />{t('fees.courses.noPayer')}
                          </span>
                        ) : <span className="text-muted-foreground">–</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.enrollmentCount}</td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setOpen(expanded ? null : r.courseId)}
                          aria-expanded={expanded}
                          aria-label={t('fees.courses.editCourse', { title: r.title })}
                        >
                          {expanded ? <ChevronDown className="w-4 h-4 mr-1" /> : <ChevronRight className="w-4 h-4 mr-1" />}
                          {t('fees.courses.edit')}
                        </Button>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bg-muted/30">
                        <td colSpan={5} className="px-4 py-3">
                          <CourseInstructorsSection
                            compact
                            courseId={r.courseId}
                            instructors={instructors}
                            links={links}
                            payerIds={billingEnabled && payersAvailable ? payers.get(r.courseId) ?? EMPTY : undefined}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
