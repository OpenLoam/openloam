import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Check, Loader2, MessageSquare, SlidersHorizontal, RotateCcw, CreditCard, TrendingUp, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { useTranslation } from 'react-i18next';
import { refundErrorKey } from '@/lib/checkoutErrors';
import { functionErrorText, readFunctionError } from '@/lib/functionError';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { filterPaidInvoices, type PaidInvoiceRow } from '@/lib/invoiceAdmin';
import { withEarlierEventNames } from '@/lib/earlierEventPurchases';
import { fromInvoiceOrders, KIND_COLUMN } from '@/lib/invoiceOrdersDb';
import type { Course } from '@/components/admin/types';
import { PaymentSettingsSection } from '@/components/admin/PaymentSettingsSection';

/* ─── Betalningar tab ─── */
type PaymentRow = {
  id: string;
  user_id: string | null;
  course_id: string | null;
  service_id: string | null;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  purchase_type: string | null;
  amount_cents: number | null;
  currency: string | null;
  status: string;
  created_at: string;
  completed_at: string | null;
  user_email: string | null;
  display_name: string | null;
  item_title: string | null;
  admin_note: string | null;
  coupon_code: string | null;
  discount_cents: number;
  original_amount_cents: number | null;
  customer_type: 'private' | 'company' | null;
};

export function PaymentsTab({ courses }: { courses: Course[] }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [filterType, setFilterType] = useState('all');
  const [filterCustomerType, setFilterCustomerType] = useState('all');
  const [filterStatus, setFilterStatus] = useState('completed');
  const [userSearch, setUserSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [refundError, setRefundError] = useState<string | null>(null);
  const [markRefundingId, setMarkRefundingId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState<{ paymentId: string; note: string } | null>(null);
  const noteForm = useUnsavedForm(editingNote, { open: !!editingNote });
  const openNote = (paymentId: string, note: string | null) => { setEditingNote({ paymentId, note: note ?? '' }); noteForm.loaded(); };

  const itemTypeLabel = (type: string | null) =>
    type === 'service' ? t('users.modeService')
      : type === 'event' ? t('payments.event')
      : type === 'bundle' ? t('payments.bundle')
      : t('users.modeCourse');

  // ── Fetch payments via admin RPC (joined with auth.users for email) ──────
  const { data: payments = [], isLoading, isError, error: queryError } = useQuery({
    queryKey: ['admin-payments'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_admin_payments');
      if (error) {
        // Fallback: if the RPC is missing (migration not run), fetch directly from payments
        if (error.code === '42883' || error.message?.includes('does not exist')) {
          const { data: fallback, error: fbErr } = await supabase
            .from('payments')
            .select('*')
            .order('created_at', { ascending: false });
          if (fbErr) throw fbErr;
          return (fallback ?? []).map((p) => ({
            ...p,
            user_email: p.user_email ?? null,
            display_name: null,
            service_id: p.service_id ?? null,
            item_title: null,
            admin_note: p.admin_note ?? null,
            coupon_code: p.coupon_code ?? null,
            discount_cents: p.discount_cents ?? 0,
            original_amount_cents: p.original_amount_cents ?? null,
          })) as PaymentRow[];
        }
        throw error;
      }
      return withEarlierEventNames((data ?? []) as PaymentRow[]);
    },
  });

  // Paid invoice purchases (services and courses) create no row in payments; they only count in the total, not in the list
  // (they are handled under Fakturor). Same rule as the overview cards in Admin.tsx.
  const { data: paidInvoices = [] } = useQuery({
    queryKey: ['admin-payments-paid-invoices'],
    queryFn: async () => {
      const { data, error } = await fromInvoiceOrders()
        .select('amount_paid_cents, paid_at, invoice_company_name, purchase_type')
        .eq('payment_status', 'paid')
        .neq(KIND_COLUMN, 'instructor_fee'); // instructor fees are not sales
      if (error) throw error;
      return (data ?? []) as unknown as PaidInvoiceRow[];
    },
  });

  // ── Manual status marking (DB-only via Edge Function with service role) ────
  // Direct DB calls are blocked by RLS (no admin UPDATE policy on payments).
  // The Edge Function runs with the service role key and bypasses RLS.
  const markRefundMutation = useMutation({
    mutationFn: async (paymentId: string) => {
      const res = await supabase.functions.invoke('create-refund', {
        body: { paymentId, dbOnly: true },
      });
      if (res.error) {
        const { payload } = await readFunctionError(res.error);
        throw new Error(functionErrorText(t, payload, { detail: true }) ?? res.error.message);
      }
      if (res.data?.error) throw new Error(res.data.error);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-payments'] });
      setMarkRefundingId(null);
    },
    onError: (err: Error) => {
      setRefundError(err.message);
    },
  });

  // ── Refund ─────────────────────────────────────────────────────────────────
  const refundMutation = useMutation({
    mutationFn: async (paymentId: string) => {
      const res = await supabase.functions.invoke('create-refund', {
        body: { paymentId },
      });
      if (res.error) {
        const { code, payload } = await readFunctionError(res.error);
        // Known codes from platform mode get a text of their own for refunds.
        const key = refundErrorKey(code);
        throw new Error(key ? t(key) : functionErrorText(t, payload, { detail: true }) ?? res.error.message);
      }
      if (res.data?.error) throw new Error(res.data.error);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-payments'] });
      setRefundingId(null);
      setRefundError(null);
    },
    onError: (err: Error) => {
      setRefundError(err.message);
    },
  });

  // ── Save admin note ─────────────────────────────────────────────────────
  const saveNoteMutation = useMutation({
    mutationFn: async ({ paymentId, note }: { paymentId: string; note: string }) => {
      const { error } = await supabase.rpc('update_payment_note', {
        p_payment_id: paymentId,
        p_note: note,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-payments'] });
      setEditingNote(null);
    },
  });

  // ── Filter ──────────────────────────────────────────────────────────────
  const filtered = payments.filter(p => {
    if (filterType !== 'all' && p.purchase_type !== filterType) return false;
    if (filterCustomerType !== 'all' && (p.customer_type ?? 'private') !== filterCustomerType) return false;
    if (filterStatus !== 'all' && p.status !== filterStatus) return false;
    if (userSearch) {
      const q = userSearch.toLowerCase();
      if (
        !(p.user_email?.toLowerCase().includes(q) ?? false) &&
        !(p.display_name?.toLowerCase().includes(q) ?? false) &&
        !(p.user_id?.toLowerCase().includes(q) ?? false)
      ) return false;
    }
    if (dateFrom && p.created_at < dateFrom) return false;
    if (dateTo && p.created_at > dateTo + 'T23:59:59') return false;
    return true;
  });

  // ── Summary ─────────────────────────────────────────────────────────────
  const invoiceTotals = filterPaidInvoices(paidInvoices, {
    type: filterType, customerType: filterCustomerType, status: filterStatus,
    search: userSearch, dateFrom, dateTo,
  });
  const totalRevenue = filtered
    .filter(p => (p.status === 'completed' || p.status === 'paid') && p.amount_cents)
    .reduce((sum, p) => sum + (p.amount_cents ?? 0), 0) + invoiceTotals.cents;
  const totalCount = filtered.filter(p => p.status === 'completed' || p.status === 'paid').length + invoiceTotals.count;

  const refundingPayment     = refundingId     ? payments.find(p => p.id === refundingId)     : null;
  const markRefundingPayment = markRefundingId ? payments.find(p => p.id === markRefundingId) : null;

  function formatAmount(cents: number | null, currency: string | null) {
    if (cents == null) return '—';
    const cur = currency?.toUpperCase() ?? 'SEK';
    return new Intl.NumberFormat(localeFor(language), { style: 'currency', currency: cur, minimumFractionDigits: 0 }).format(cents / 100);
  }

  function statusBadge(status: string) {
    const map: Record<string, string> = {
      completed: 'bg-success/10 text-success border-success/20',
      paid:      'bg-success/10 text-success border-success/20',
      pending:   'bg-amber-500/10 text-amber-800 dark:text-amber-400 border-amber-500/20',
      failed:    'bg-destructive/10 text-destructive border-destructive/20',
      expired:   'bg-muted text-muted-foreground border-border',
      refunded:  'bg-muted text-muted-foreground border-border',
    };
    return (
      <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border ${map[status] ?? 'bg-muted text-muted-foreground'}`}>
        {t(`payments.status.${status}`, { defaultValue: status })}
      </span>
    );
  }

  return (
    <div className="space-y-5">
      {/* Confirmation dialog: refund */}
      <Dialog open={!!refundingId} onOpenChange={open => { if (!open) { setRefundingId(null); setRefundError(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <RotateCcw className="w-4 h-4" />
              {t('payments.refundTitle')}
            </DialogTitle>
          </DialogHeader>
          {refundingPayment && (
            <div className="space-y-3 py-1">
              <p className="text-sm text-foreground">
                {t('payments.refundConfirmBefore')} <strong>{formatAmount(refundingPayment.amount_cents, refundingPayment.currency)}</strong> {t('payments.refundConfirmTo')}{' '}
                <strong>{refundingPayment.user_email ?? refundingPayment.display_name ?? t('payments.unknownUser')}</strong>?
              </p>
              <p className="text-xs text-muted-foreground">
                {itemTypeLabel(refundingPayment.purchase_type)}: {refundingPayment.item_title} · {t('csv.date')}: {new Date(refundingPayment.created_at).toLocaleDateString(localeFor(language))}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('payments.refundWarning')}
              </p>
              {refundError && (
                <p className="text-xs text-destructive bg-destructive/5 border border-destructive/20 rounded-md px-3 py-2">
                  {refundError}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setRefundingId(null); setRefundError(null); }}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={refundMutation.isPending}
              onClick={() => refundingId && refundMutation.mutate(refundingId)}
            >
              {refundMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5 mr-1.5" />}
              {t('payments.refund')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: mark as refunded (DB-only, Stripe already handled) */}
      <Dialog open={!!markRefundingId} onOpenChange={open => { if (!open) { setMarkRefundingId(null); setRefundError(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Check className="w-4 h-4 text-muted-foreground" />
              {t('payments.markRefunded')}
            </DialogTitle>
          </DialogHeader>
          {markRefundingPayment && (
            <div className="space-y-3 py-1">
              <p className="text-sm text-foreground">
                {t('payments.markBefore')} <strong>{formatAmount(markRefundingPayment.amount_cents, markRefundingPayment.currency)}</strong> {t('payments.markFor')}{' '}
                <strong>{markRefundingPayment.user_email ?? markRefundingPayment.display_name ?? t('payments.unknown')}</strong> {t('payments.markAfter')}
              </p>
              <p className="text-xs text-muted-foreground bg-muted/40 border border-border rounded-md px-3 py-2">
                {t('payments.markHint')}
              </p>
              {refundError && (
                <p className="text-xs text-destructive bg-destructive/5 border border-destructive/20 rounded-md px-3 py-2">{refundError}</p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setMarkRefundingId(null); setRefundError(null); }}>{t('common.cancel')}</Button>
            <Button
              variant="outline"
              disabled={markRefundMutation.isPending}
              onClick={() => markRefundingId && markRefundMutation.mutate(markRefundingId)}
            >
              {markRefundMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1.5" />}
              {t('payments.markRefunded')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: edit admin note */}
      <Dialog open={!!editingNote} onOpenChange={open => { if (!open) noteForm.guard(() => setEditingNote(null)); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-muted-foreground" />
              {t('payments.note')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <p className="text-xs text-muted-foreground">
              {t('payments.noteHint')}
            </p>
            <Textarea
              aria-label={t('payments.note')}
              value={editingNote?.note ?? ''}
              onChange={e => setEditingNote(prev => prev ? { ...prev, note: e.target.value } : null)}
              placeholder={t('payments.notePlaceholder')}
              className="min-h-[100px] text-sm"
              autoFocus
            />
            {saveNoteMutation.isError && (
              <p className="text-xs text-destructive bg-destructive/5 border border-destructive/20 rounded-md px-3 py-2">
                {(saveNoteMutation.error as Error)?.message}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => noteForm.guard(() => setEditingNote(null))}>{t('common.cancel')}</Button>
            <Button
              disabled={saveNoteMutation.isPending}
              onClick={() => editingNote && saveNoteMutation.mutate({ paymentId: editingNote.paymentId, note: editingNote.note })}
            >
              {saveNoteMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1.5" />}
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PaymentSettingsSection />

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-4">
        <div className="bg-card border border-border rounded-xl p-5 card-shadow">
          <div className="flex items-center gap-2 mb-1">
            <TrendingUp className="w-4 h-4 text-success" />
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">{t('payments.totalRevenue')}</p>
          </div>
          <p className="text-2xl font-bold text-foreground">{formatAmount(totalRevenue, 'SEK')}</p>
          {invoiceTotals.count > 0 && (
            <p className="text-xs text-muted-foreground mt-1">
              {t('payments.invoiceIncluded', { amount: formatAmount(invoiceTotals.cents, 'SEK'), count: invoiceTotals.count })}
            </p>
          )}
        </div>
        <div className="bg-card border border-border rounded-xl p-5 card-shadow">
          <div className="flex items-center gap-2 mb-1">
            <CreditCard className="w-4 h-4 text-accent" />
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">{t('payments.completedCount')}</p>
          </div>
          <p className="text-2xl font-bold text-foreground">{totalCount}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-card border border-border rounded-xl p-4 card-shadow">
        <p className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-accent" />
          {t('payments.filter')}
        </p>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="space-y-1">
            <label htmlFor="payments-type" className="text-xs text-muted-foreground">{t('payments.type')}</label>
            <select
              id="payments-type"
              value={filterType}
              onChange={e => setFilterType(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background text-sm px-2 text-foreground"
            >
              <option value="all">{t('payments.allTypes')}</option>
              <option value="course">{t('users.modeCourse')}</option>
              <option value="bundle">{t('payments.bundle')}</option>
              <option value="service">{t('users.modeService')}</option>
              <option value="event">{t('payments.event')}</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="payments-customer-type" className="text-xs text-muted-foreground">{t('payments.customerType')}</label>
            <select
              id="payments-customer-type"
              value={filterCustomerType}
              onChange={e => setFilterCustomerType(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background text-sm px-2 text-foreground"
            >
              <option value="all">{t('payments.allCustomers')}</option>
              <option value="private">{t('payments.private')}</option>
              <option value="company">{t('payments.company')}</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="payments-status-label" className="text-xs text-muted-foreground">{t('payments.statusLabel')}</label>
            <select
              id="payments-status-label"
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background text-sm px-2 text-foreground"
            >
              <option value="all">{t('payments.allStatuses')}</option>
              {(['completed', 'paid', 'pending', 'failed', 'expired', 'refunded'] as const).map(s => (
                <option key={s} value={s}>{t(`payments.status.${s}`)}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="payments-date-from" className="text-xs text-muted-foreground">{t('payments.dateFrom')}</label>
            <input
              id="payments-date-from"
              type="date"
              value={dateFrom}
              onChange={e => setDateFrom(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background text-sm px-2 text-foreground"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="payments-date-to" className="text-xs text-muted-foreground">{t('payments.dateTo')}</label>
            <input
              id="payments-date-to"
              type="date"
              value={dateTo}
              onChange={e => setDateTo(e.target.value)}
              className="w-full h-8 rounded-md border border-input bg-background text-sm px-2 text-foreground"
            />
          </div>
        </div>
        <div className="mt-3 relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <input
            type="text"
            aria-label={t('payments.searchPlaceholder')}
            value={userSearch}
            onChange={e => setUserSearch(e.target.value)}
            placeholder={t('payments.searchPlaceholder')}
            className="w-full h-8 rounded-md border border-input bg-background text-sm pl-8 pr-3 text-foreground placeholder:text-muted-foreground"
          />
        </div>
      </div>

      {/* Payments table */}
      <div className="bg-card border border-border rounded-xl overflow-hidden card-shadow">
        {isLoading ? (
          <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : isError ? (
          <div className="text-center py-12 space-y-2">
            <p className="text-destructive text-sm font-medium">{t('payments.loadError')}</p>
            <p className="text-xs text-muted-foreground font-mono">{(queryError as Error)?.message}</p>
            <p className="text-xs text-muted-foreground">{t('payments.migrationHintBefore')} <code className="bg-muted px-1 rounded">20260307_admin_payments_rpc.sql</code> {t('payments.migrationHintAfter')}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground text-sm">{t('payments.noneMatch')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('csv.date')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('payments.userEmail')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('reviews.product')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('payments.type')}</th>
                  <th className="text-right px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('csv.amount')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('payments.statusLabel')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('payments.coupon')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('payments.noteColumn')}</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map(p => (
                  <tr key={p.id} className="hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                      {new Date(p.created_at).toLocaleDateString(localeFor(language))}
                    </td>
                    <td className="px-4 py-3">
                      <div>
                        {/* Email is the primary identifier (matches Stripe) */}
                        <p className="font-medium text-foreground text-xs font-mono">
                          {p.user_email ?? '—'}
                        </p>
                        {p.display_name && (
                          <p className="text-xs text-muted-foreground">{p.display_name}</p>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-foreground">{p.item_title ?? '—'}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1">
                        {p.purchase_type === 'bundle' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-accent/10 text-accent border border-accent/20">
                            {t('payments.bundle')}
                          </span>
                        ) : p.purchase_type === 'service' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-blue-100 text-blue-700 border border-blue-200 dark:bg-blue-900/20 dark:text-blue-400 dark:border-blue-800">
                            {t('users.modeService')}
                          </span>
                        ) : p.purchase_type === 'event' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-purple-100 text-purple-700 border border-purple-200 dark:bg-purple-900/20 dark:text-purple-400 dark:border-purple-800">
                            {t('payments.event')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-muted text-muted-foreground border border-border">
                            {t('users.modeCourse')}
                          </span>
                        )}
                        {p.customer_type && (
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border ${
                            p.customer_type === 'company'
                              ? 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-900/20 dark:text-orange-400 dark:border-orange-800'
                              : 'bg-muted/50 text-muted-foreground border-border'
                          }`}>
                            {p.customer_type === 'company' ? t('payments.company') : t('payments.private')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-foreground whitespace-nowrap">
                      {formatAmount(p.amount_cents, p.currency)}
                    </td>
                    <td className="px-4 py-3">
                      {statusBadge(p.status)}
                    </td>
                    <td className="px-4 py-3">
                      {p.coupon_code ? (
                        <div>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-accent/10 text-accent border border-accent/20 font-mono">
                            {p.coupon_code}
                          </span>
                          {p.discount_cents > 0 && (
                            <p className="text-xs text-muted-foreground mt-0.5">
                              −{formatAmount(p.discount_cents, p.currency)}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 max-w-[180px]">
                      {p.admin_note ? (
                        <button
                          title={p.admin_note}
                          onClick={() => openNote(p.id, p.admin_note)}
                          className="text-xs text-foreground text-left line-clamp-2 hover:text-accent transition-colors cursor-pointer"
                        >
                          {p.admin_note}
                        </button>
                      ) : (
                        <button
                          onClick={() => openNote(p.id, null)}
                          className="text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                          title={t('payments.addNote')}
                        >
                          —
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Button
                          aria-label={`${p.admin_note ? t('payments.editNote') : t('payments.addNote')}: ${p.user_email ?? p.display_name ?? p.item_title}`}
                          size="sm"
                          variant="ghost"
                          className={`h-7 w-7 p-0 ${p.admin_note ? 'text-accent hover:text-accent/80' : 'text-muted-foreground hover:text-foreground'}`}
                          title={p.admin_note ? t('payments.editNote') : t('payments.addNote')}
                          onClick={() => openNote(p.id, p.admin_note)}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </Button>
                        {p.status === 'completed' && (p.amount_cents ?? 0) > 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-muted-foreground hover:text-destructive"
                            title={t('payments.refundTooltip')}
                            onClick={() => { setRefundingId(p.id); setRefundError(null); }}
                          >
                            <RotateCcw className="w-3 h-3 mr-1" />
                            {t('payments.refund')}
                          </Button>
                        )}
                        {(p.status === 'completed' || p.status === 'paid') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-muted-foreground hover:text-foreground"
                            title={(p.amount_cents ?? 0) === 0 ? t('payments.syncTooltipFree') : t('payments.syncTooltip')}
                            onClick={() => { setMarkRefundingId(p.id); setRefundError(null); }}
                          >
                            <Check className="w-3 h-3 mr-1" />
                            {t('payments.sync')}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
