import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { FileText, Loader2, Receipt } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { useInstructors } from '@/hooks/useInstructors';
import { useInstructorBilling } from '@/hooks/useInstructorBilling';
import { formatCurrency, localeFor } from '@/lib/formatDate';
import { FEE_QUERY_KEYS, feesByCourse, feesByInstructor, feesReturnParam, summarizeFees, type FeeRow } from '@/lib/instructorBilling';
import { Button } from '@/components/ui/button';
import type { Course } from '@/components/admin/types';
import { AdminFeesView } from './AdminFeesView';
import { StatementDialog } from './StatementDialog';
import { UnfinishedPayment } from './UnfinishedPayment';

type StatementRow = {
  id: string;
  created_at: string;
  status: 'open' | 'invoiced' | 'paid' | 'cancelled';
  payment_method: 'card' | 'invoice';
  fee_count: number;
  currency: string;
  net_amount_cents: number;
  tax_amount_cents: number;
  invoice_sent_at: string | null;
  invoice_number: string | null;
  paid_at: string | null;
  /** Set when the card payment went through a platform (Stripe Connect). */
  stripe_account_id: string | null;
};

/**
 * The Fees tab. Instructors see their fees per course and their statements, and can create a
 * statement to pay by card or by invoice, also after the fee is turned off. A card payment left
 * halfway can be continued or cancelled in the list (UnfinishedPayment). Admins see an overview per instructor and handle invoice
 * statements here (InvoicesTab only="instructorFees"); card payments are recorded by the webhook.
 * RLS limits access: instructors read only their own rows, admins all.
 */
export function InstructorFeesTab({ courses, isAdmin, onGoToModules }: {
  courses: Course[]; isAdmin: boolean;
  /** Admins: opens Settings, where the module switch is. */
  onGoToModules: () => void;
}) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { user } = useAuth();
  const { billing, isLoaded: billingLoaded } = useInstructorBilling();
  const [dialogOpen, setDialogOpen] = useState(false);
  const statementsHeading = useRef<HTMLHeadingElement>(null);
  const queryClient = useQueryClient();

  // The return from Stripe (`?tab=avgifter&fees=paid|cancelled`): show a message once and remove the parameter.
  const [searchParams, setSearchParams] = useSearchParams();
  const feesReturn = feesReturnParam(searchParams.get('fees'));
  useEffect(() => {
    if (!feesReturn) return;
    if (feesReturn === 'paid') toast.success(t('fees.returnPaid'));
    else toast(t('fees.returnCancelled'));
    void Promise.all(FEE_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('fees');
      return next;
    }, { replace: true });
  }, [feesReturn, queryClient, setSearchParams, t]);

  const { data: fees = [], isLoading, isError } = useQuery({
    queryKey: ['instructor-fees', isAdmin ? 'all' : user?.id],
    enabled: !!user,
    queryFn: async () => {
      let q = supabase.from('instructor_fees')
        .select('id, course_id, instructor_id, amount_cents, currency, status, created_at')
        .order('created_at', { ascending: false });
      if (!isAdmin) q = q.eq('instructor_id', user!.id);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as FeeRow[];
    },
  });

  const { data: statements = [] } = useQuery({
    queryKey: ['instructor-statements', isAdmin ? 'all' : user?.id],
    enabled: !!user && !isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from('instructor_statements')
        .select('id, created_at, status, payment_method, fee_count, currency, net_amount_cents, tax_amount_cents, invoice_sent_at, invoice_number, paid_at, stripe_account_id')
        .eq('instructor_id', user!.id)
        // Abandoned card payments (released when the session expired) were never a debt: hidden.
        .or('payment_method.eq.invoice,status.neq.cancelled')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as StatementRow[];
    },
  });

  const { data: ownFee } = useQuery({
    queryKey: ['instructor-own-fee', user?.id],
    enabled: !!user && !isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('instructor_fee_cents').eq('id', user!.id).maybeSingle();
      if (error) throw error;
      return data?.instructor_fee_cents ?? null;
    },
  });

  const { data: instructorData } = useInstructors(isAdmin);

  const currency = billing.currency;
  const money = (cents: number, cur = currency) => formatCurrency(cents, cur, language);
  const fmtDate = (iso: string | null) => (iso
    ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'short', year: 'numeric' })
    : '–');
  const titleById = useMemo(() => new Map(courses.map((c) => [c.id, c.title])), [courses]);

  const summary = summarizeFees(fees, currency, billing.creditDays);
  const otherCurrency = fees.some((f) => f.currency !== currency);

  if (isLoading) return <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />;
  if (isError) return <p className="text-sm text-destructive">{t('fees.loadError')}</p>;

  const bucket = (count: number, cents: number) => t('fees.bucket', { count, amount: money(cents) });

  if (isAdmin) return <AdminFeesView courses={courses} fees={fees} onGoToModules={onGoToModules} />;

  const feePerEnrollment = ownFee ?? billing.feeCents;
  const byCourse = feesByCourse(fees, currency, billing.creditDays);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold flex items-center gap-2"><Receipt className="w-5 h-5" />{t('fees.title')}</h2>
        {/* Off: the price no longer applies, only what is already owed remains. */}
        {billingLoaded && !billing.enabled ? (
          <p className="text-sm text-amber-800">{t('fees.instructorOffNote')}</p>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t('fees.instructorIntro', {
              fee: money(feePerEnrollment),
              tax: billing.pricesIncludeTax ? t('fees.inclTax') : t('fees.exclTax'),
              days: billing.creditDays,
            })}
          </p>
        )}
      </div>

      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        {([
          ['billable', summary.billable],
          ['waiting', summary.waiting],
          ['billed', summary.billed],
          ['paid', summary.paid],
        ] as const).map(([key, b]) => (
          <div key={key} className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">{t(`fees.col.${key}`)}</p>
            <p className="font-display text-xl font-semibold">{money(b.cents)}</p>
            <p className="text-xs text-muted-foreground">{t('fees.enrollments', { count: b.count })}</p>
          </div>
        ))}
      </div>
      {summary.waiting.count > 0 && (
        <p className="text-xs text-muted-foreground">{t('fees.waitingHint', { days: billing.creditDays })}</p>
      )}
      {otherCurrency && <p className="text-xs text-muted-foreground">{t('fees.otherCurrency')}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => setDialogOpen(true)} disabled={summary.billable.count === 0}>
          <FileText className="w-4 h-4 mr-2" />
          {t('fees.createStatement')}
        </Button>
        {summary.billable.count === 0 && <p className="text-sm text-muted-foreground">{t('fees.nothingToBill')}</p>}
      </div>

      {byCourse.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-semibold">{t('fees.perCourse')}</h3>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t('fees.col.course')}</th>
                  <th className="px-3 py-2 font-medium">{t('fees.col.billable')}</th>
                  <th className="px-3 py-2 font-medium">{t('fees.col.waiting')}</th>
                  <th className="px-3 py-2 font-medium">{t('fees.col.billed')}</th>
                  <th className="px-3 py-2 font-medium">{t('fees.col.paid')}</th>
                </tr>
              </thead>
              <tbody>
                {byCourse.map(({ courseId, summary: s }) => (
                  <tr key={courseId ?? 'none'} className="border-t border-border">
                    <td className="px-3 py-2">{(courseId && titleById.get(courseId)) || t('fees.unknownCourse')}</td>
                    <td className="px-3 py-2">{s.billable.count}</td>
                    <td className="px-3 py-2">{s.waiting.count}</td>
                    <td className="px-3 py-2">{s.billed.count}</td>
                    <td className="px-3 py-2">{s.paid.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h3 ref={statementsHeading} tabIndex={-1} className="font-semibold">{t('fees.statements')}</h3>
        {statements.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('fees.noStatements')}</p>
        ) : (
          <ul className="space-y-2">
            {statements.map((st) => (
              <li key={st.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                <div>
                  <p className="font-medium">{fmtDate(st.created_at)} · {t('fees.enrollments', { count: st.fee_count })}</p>
                  <p className="text-xs text-muted-foreground">
                    {st.status === 'paid'
                      ? t(st.payment_method === 'card' ? 'fees.statementPaidCard' : 'fees.statementPaid', { date: fmtDate(st.paid_at) })
                      : st.status === 'cancelled' ? t('fees.statementCancelled')
                      : st.status === 'open' ? t('fees.statementOpen')
                        : st.invoice_sent_at ? t('fees.statementSent', { date: fmtDate(st.invoice_sent_at), number: st.invoice_number ?? '–' })
                          : t('fees.statementToInvoice')}
                  </p>
                </div>
                <p className="font-semibold">{money(st.net_amount_cents + st.tax_amount_cents, st.currency)}</p>
                {st.status === 'open' && (
                  <UnfinishedPayment
                    statementId={st.id}
                    date={fmtDate(st.created_at)}
                    canResume={!st.stripe_account_id}
                    onSettled={() => statementsHeading.current?.focus()}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <StatementDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        billableCents={summary.billable.cents}
        billableCount={summary.billable.count}
        currency={currency}
        pricesIncludeTax={billing.pricesIncludeTax}
      />
    </div>
  );
}
