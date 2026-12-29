import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { InstructorFeeOverride } from './InstructorFeeOverride';
import { toMajor, type InstructorFeeRow } from './feeOverrides';
import { buildInstructorFeeRows, type OverviewCourse, type OverviewLink } from '@/lib/feeOverview';
import type { FeeSummary } from '@/lib/instructorBilling';

/**
 * Avgifter → Utbildare: one row per instructor with their own price (editable), the courses
 * they are linked to (paid ones marked) and their fees: billable, still within the credit period, paid.
 */
export function FeeInstructorsPanel({
  overrides, courses, links, payers, standardCents, currency, summaries, money, onOpenCourses,
}: {
  overrides: InstructorFeeRow[];
  courses: OverviewCourse[];
  links: OverviewLink[];
  payers: Map<string, ReadonlySet<string>>;
  standardCents: number;
  currency: string;
  summaries: Map<string | null, FeeSummary>;
  money: (cents: number) => string;
  onOpenCourses: () => void;
}) {
  const { t } = useTranslation('admin');
  const rows = useMemo(
    () => buildInstructorFeeRows(overrides, courses, links, payers, standardCents),
    [overrides, courses, links, payers, standardCents],
  );
  const overrideById = useMemo(() => new Map(overrides.map((o) => [o.id, o])), [overrides]);

  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t('fees.instructors.empty')}</p>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {t('fees.instructors.intro')} {t('fees.settings.overridesHint', { fee: toMajor(standardCents), currency })}
      </p>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{t('fees.col.instructor')}</th>
              <th className="px-3 py-2 font-medium">{t('fees.instructors.ownFee')}</th>
              <th className="px-3 py-2 font-medium">{t('fees.instructors.courses')}</th>
              <th className="px-3 py-2 font-medium text-right">{t('fees.col.billable')}</th>
              <th className="px-3 py-2 font-medium text-right">{t('fees.col.waiting')}</th>
              <th className="px-3 py-2 font-medium text-right">{t('fees.col.paid')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const s = summaries.get(r.id);
              return (
                <tr key={r.id} className="border-t border-border align-top">
                  <td className="px-3 py-2 font-medium">{r.label}</td>
                  <td className="px-3 py-2">
                    <InstructorFeeOverride row={overrideById.get(r.id)!} />
                    <p className="text-xs text-muted-foreground mt-1">
                      {r.feeCents > 0 ? t('fees.instructors.perEnrolment', { amount: money(r.feeCents) }) : t('fees.courses.noFee')}
                    </p>
                  </td>
                  <td className="px-3 py-2">
                    {r.courses.length === 0 ? (
                      <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={onOpenCourses}>
                        {t('fees.instructors.noCourses')}
                      </button>
                    ) : (
                      <ul className="flex flex-wrap gap-1.5">
                        {r.courses.map((c) => (
                          <li
                            key={c.courseId}
                            className={`rounded-full px-2 py-0.5 text-xs ${c.pays ? 'bg-accent/10 text-accent' : 'bg-muted text-muted-foreground'}`}
                          >
                            {c.title}{c.pays && ` · ${t('fees.instructors.pays')}`}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(s?.billable.cents ?? 0)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(s?.waiting.cents ?? 0)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(s?.paid.cents ?? 0)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
