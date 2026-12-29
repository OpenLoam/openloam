import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { Loader2, FileText, Check, Ban, Send } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor, formatCurrency } from '@/lib/formatDate';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { invoiceGrossCents, invoiceStage, type InvoiceRow } from '@/lib/invoiceAdmin';
import { fromInvoiceOrders, INVOICE_RPC, KIND_COLUMN } from '@/lib/invoiceOrdersDb';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';

type Filter = 'open' | 'paid' | 'cancelled' | 'all';
type Action = { kind: 'sent' | 'paid' | 'cancel'; row: InvoiceRow };

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
const callRpc: Rpc = (fn, args) => (supabase as unknown as { rpc: Rpc }).rpc(fn, args);

/**
 * `only`: 'sales' (the Fakturor tab, course and service purchases) or 'instructorFees' (the Avgifter tab,
 * the instructors' summaries; also works when the payments module is off).
 */
export function InvoicesTab({ only = 'sales' }: { only?: 'sales' | 'instructorFees' }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>('open');
  const [action, setAction] = useState<Action | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [sentAt, setSentAt] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { guard, loaded } = useUnsavedForm({ invoiceNumber, sentAt }, { open: action?.kind === 'sent' });

  const fmtDate = (iso: string | null) => {
    if (!iso) return '–';
    const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
    return d.toLocaleDateString(localeFor(language), { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const fmtMoney = (cents: number, currency: string | null) => formatCurrency(cents, currency ?? 'SEK', language);

  const { data: rows = [], isLoading, isError } = useQuery({
    queryKey: ['admin-invoices', only],
    queryFn: async () => {
      const base = fromInvoiceOrders()
        .select('*')
        .in('payment_status', ['invoiced', 'paid', 'cancelled'] as string[]);
      const { data, error: err } = await (only === 'instructorFees' ? base.eq(KIND_COLUMN, 'instructor_fee') : base.neq(KIND_COLUMN, 'instructor_fee'))
        .order('created_at', { ascending: false });
      if (err) throw err;
      return (data ?? []) as unknown as InvoiceRow[];
    },
  });

  const run = useMutation({
    mutationFn: async (a: Action) => {
      const rpc = INVOICE_RPC[a.row.kind];
      const { error: err } = a.kind === 'sent'
        ? await callRpc(rpc.sent, {
          [rpc.idParam]: a.row.id,
          p_invoice_number: invoiceNumber.trim() || null,
          p_sent_at: sentAt || null,
        })
        : a.kind === 'paid'
          ? await callRpc(rpc.paid, { [rpc.idParam]: a.row.id })
          : await callRpc(rpc.cancel, { [rpc.idParam]: a.row.id });
      if (err) throw new Error(err.message);
      // Cancelled course invoice: remove the Discord module role as with removal. Best effort:
      // errors (e.g. 503 integration_not_configured) are ignored because access is already gone in the database.
      if (a.kind === 'cancel' && a.row.kind === 'course' && a.row.course_id && a.row.user_id) {
        try {
          await supabase.functions.invoke('discord-remove-enrollment-role', { body: { courseId: a.row.course_id, userId: a.row.user_id } });
        } catch (e) {
          console.warn('discord-remove-enrollment-role failed:', e);
        }
      }
    },
    onSuccess: () => {
      setAction(null);
      queryClient.invalidateQueries({ queryKey: ['admin-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['admin-service-users'] });
      queryClient.invalidateQueries({ queryKey: ['admin-dash'] });
      queryClient.invalidateQueries({ queryKey: ['admin-payments-paid-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['admin-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['instructor-fees'] });
    },
    onError: (e: Error) => setError(e.message),
  });

  const openAction = (kind: Action['kind'], row: InvoiceRow) => {
    setError(null);
    setInvoiceNumber(row.invoice_number ?? '');
    setSentAt(row.invoice_sent_at ?? new Date().toISOString().slice(0, 10));
    setAction({ kind, row });
    loaded();
  };

  const visible = rows.filter((r) => {
    if (filter === 'open') return r.payment_status === 'invoiced';
    if (filter === 'paid') return r.payment_status === 'paid';
    if (filter === 'cancelled') return r.payment_status === 'cancelled';
    return true;
  });
  const openRows = rows.filter((r) => r.payment_status === 'invoiced');
  const openTotal = openRows.reduce((sum, r) => sum + invoiceGrossCents(r), 0);
  const openCurrency = openRows[0]?.currency_paid ?? 'SEK';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {only === 'sales' ? (
          <div>
            <h2 className="font-display text-xl font-semibold flex items-center gap-2"><FileText className="w-5 h-5" />{t('invoices.title')}</h2>
            <p className="text-sm text-muted-foreground">{t('invoices.intro')}</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('invoices.introFees')}</p>
        )}
        <p className="text-sm">
          {t('invoices.openSummary', { count: openRows.length, total: fmtMoney(openTotal, openCurrency) })}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['open', 'paid', 'cancelled', 'all'] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1 rounded-full text-sm ${filter === f ? 'bg-foreground text-background' : 'border border-border text-muted-foreground hover:text-foreground'}`}
          >
            {t(`invoices.filter.${f}`)}
          </button>
        ))}
      </div>

      {isLoading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
      {isError && <p className="text-sm text-destructive">{t('invoices.loadError')}</p>}
      {!isLoading && !isError && visible.length === 0 && <p className="text-sm text-muted-foreground">{t('invoices.empty')}</p>}

      <div className="space-y-3">
        {visible.map((r) => {
          const stage = invoiceStage(r);
          return (
            <div key={r.id} className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{r.invoice_company_name} <span className="text-muted-foreground font-normal">· {r.invoice_org_nr}</span></p>
                  <p className="text-sm text-muted-foreground">
                    {r.kind === 'instructor_fee'
                      ? t('invoices.kindInstructorFee', { count: r.fee_count ?? 0 })
                      : `${t(r.kind === 'course' ? 'invoices.kindCourse' : 'invoices.kindService')}: ${r.item_title ?? '–'}`} · {fmtDate(r.created_at)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-semibold">{fmtMoney(invoiceGrossCents(r), r.currency_paid)}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('invoices.netTax', { net: fmtMoney(r.net_amount_cents, r.currency_paid), tax: r.tax_name || t('invoices.tax'), rate: r.tax_rate })}
                  </p>
                </div>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
                <div><dt className="inline text-muted-foreground">{t('invoices.address')}: </dt><dd className="inline whitespace-pre-line">{r.invoice_address}</dd></div>
                <div><dt className="inline text-muted-foreground">{t('invoices.email')}: </dt><dd className="inline">{r.invoice_email || '–'}</dd></div>
                <div><dt className="inline text-muted-foreground">{t('invoices.reference')}: </dt><dd className="inline">{r.invoice_reference || '–'}</dd></div>
                {r.kind !== 'instructor_fee' && (
                  <div><dt className="inline text-muted-foreground">{t('invoices.coupon')}: </dt><dd className="inline">{r.coupon_code || '–'}</dd></div>
                )}
                <div><dt className="inline text-muted-foreground">{t('invoices.invoiceNumber')}: </dt><dd className="inline">{r.invoice_number || '–'}</dd></div>
                <div><dt className="inline text-muted-foreground">{t('invoices.sentAt')}: </dt><dd className="inline">{fmtDate(r.invoice_sent_at)}</dd></div>
                {r.paid_at && <div><dt className="inline text-muted-foreground">{t('invoices.paidAt')}: </dt><dd className="inline">{fmtDate(r.paid_at)}</dd></div>}
              </dl>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${stage === 'paid' ? 'bg-green-100 text-green-800' : stage === 'cancelled' ? 'bg-muted text-muted-foreground' : 'bg-amber-100 text-amber-900'}`}>
                  {t(`invoices.stage.${stage}`)}
                </span>
                {r.payment_status === 'invoiced' && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => openAction('sent', r)}>
                      <Send className="w-3.5 h-3.5 mr-1.5" />{t(stage === 'sent' ? 'invoices.editSent' : 'invoices.markSent')}
                    </Button>
                    <Button size="sm" onClick={() => openAction('paid', r)}>
                      <Check className="w-3.5 h-3.5 mr-1.5" />{t('invoices.markPaid')}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => openAction('cancel', r)}>
                      <Ban className="w-3.5 h-3.5 mr-1.5" />{t('invoices.cancel')}
                    </Button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <Dialog open={!!action} onOpenChange={(o) => { if (!o && !run.isPending) guard(() => setAction(null)); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{action && t(`invoices.dialog.${action.kind}.title`)}</DialogTitle>
            <DialogDescription>
              {action && t(`invoices.dialog.${action.kind}.${action.kind === 'cancel' && action.row.kind === 'course' ? 'bodyCourse' : action.kind === 'cancel' && action.row.kind === 'instructor_fee' ? 'bodyFees' : 'body'}`, {
                company: action.row.invoice_company_name,
                amount: fmtMoney(invoiceGrossCents(action.row), action.row.currency_paid),
              })}
            </DialogDescription>
          </DialogHeader>
          {action?.kind === 'sent' && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="inv-number">{t('invoices.invoiceNumberOptional')}</Label>
                <Input id="inv-number" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} maxLength={60} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="inv-sent">{t('invoices.sentAt')}</Label>
                <Input id="inv-sent" type="date" value={sentAt} onChange={(e) => setSentAt(e.target.value)} />
              </div>
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => guard(() => setAction(null))} disabled={run.isPending}>{t('invoices.dialog.close')}</Button>
            <Button
              variant={action?.kind === 'cancel' ? 'destructive' : 'default'}
              onClick={() => action && run.mutate(action)}
              disabled={run.isPending}
            >
              {run.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {action && t(`invoices.dialog.${action.kind}.confirm`)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
