import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Edit, Trash2, Eye, EyeOff, Check, Loader2, RotateCcw, Target } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { couponValueToInput, couponValueToStored } from '@/lib/couponAmount';
import type { Course } from '@/components/admin/types';

/* ─── Kuponger tab ─── */

type CouponRow = {
  id: string;
  code: string;
  discount_type: 'percent' | 'fixed_amount';
  discount_value: number;
  currency: string;
  max_uses: number | null;
  uses_count: number;
  valid_from: string;
  valid_to: string | null;
  course_ids: string[] | null;
  service_ids: string[] | null;
  purchase_types: string[] | null;
  min_amount_cents: number | null;
  campaign_name: string | null;
  customer_type: 'all' | 'private' | 'company';
  is_active: boolean;
  created_at: string;
  deleted_at: string | null;
};

const EMPTY_COUPON_FORM = {
  code: '',
  discount_type: 'percent' as 'percent' | 'fixed_amount',
  discount_value: '',
  max_uses: '',
  valid_from: new Date().toISOString().slice(0, 16),
  valid_to: '',
  course_ids: [] as string[],
  service_ids: [] as string[],
  purchase_types: [] as string[],
  min_amount_cents: '',
  campaign_name: '',
  customer_type: 'all' as 'all' | 'private' | 'company',
  is_active: true,
};

export function CouponsTab({ courses }: { courses: Course[] }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [showDialog, setShowDialog] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<CouponRow | null>(null);
  const [form, setForm] = useState({ ...EMPTY_COUPON_FORM });
  // The order in which boxes were ticked does not matter.
  const { guard, loaded } = useUnsavedForm({
    ...form, course_ids: [...form.course_ids].sort(), service_ids: [...form.service_ids].sort(), purchase_types: [...form.purchase_types].sort(),
  }, { open: showDialog });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);

  const { data: coupons = [], isLoading, isError, error: queryError } = useQuery({
    queryKey: ['admin-coupons'],
    queryFn: async () => {
      // Direct query against the table (covered by the RLS policy for admins)
      const { data, error } = await supabase
        .from('coupons')
        .select('*')
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as CouponRow[];
    },
  });

  const { data: services = [] } = useQuery({
    queryKey: ['admin-services-for-coupons'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('services')
        .select('id, title')
        .eq('is_published', true)
        .order('sort_order');
      if (error) throw error;
      return (data ?? []) as { id: string; title: string }[];
    },
  });

  function openCreate() {
    setEditingCoupon(null);
    setForm({ ...EMPTY_COUPON_FORM });
    setSaveError(null);
    loaded();
    setShowDialog(true);
  }

  function openEdit(c: CouponRow) {
    setEditingCoupon(c);
    setForm({
      code: c.code,
      discount_type: c.discount_type,
      discount_value: couponValueToInput(c.discount_type, c.discount_value),
      max_uses: c.max_uses != null ? String(c.max_uses) : '',
      valid_from: c.valid_from ? c.valid_from.slice(0, 16) : new Date().toISOString().slice(0, 16),
      valid_to: c.valid_to ? c.valid_to.slice(0, 16) : '',
      course_ids: c.course_ids ?? [],
      service_ids: c.service_ids ?? [],
      purchase_types: c.purchase_types ?? [],
      min_amount_cents: c.min_amount_cents != null ? String(c.min_amount_cents / 100) : '',
      campaign_name: c.campaign_name ?? '',
      customer_type: c.customer_type ?? 'all',
      is_active: c.is_active,
    });
    setSaveError(null);
    loaded();
    setShowDialog(true);
  }

  async function handleSave() {
    if (!form.code.trim() || !form.discount_value) return;
    const storedValue = couponValueToStored(form.discount_type, form.discount_value);
    if (!Number.isFinite(storedValue) || storedValue < 1) {
      setSaveError(t('coupons.invalidValue'));
      return;
    }
    setSaving(true);
    setSaveError(null);

    const { error } = await supabase.rpc('upsert_coupon', {
      p_id:               editingCoupon?.id ?? null,
      p_code:             form.code.trim().toUpperCase(),
      p_discount_type:    form.discount_type,
      p_discount_value:   storedValue,
      p_currency:         'SEK',
      p_max_uses:         form.max_uses ? parseInt(form.max_uses) : null,
      p_valid_from:       form.valid_from ? new Date(form.valid_from).toISOString() : new Date().toISOString(),
      p_valid_to:         form.valid_to ? new Date(form.valid_to).toISOString() : null,
      p_course_ids:       form.course_ids.length > 0 ? form.course_ids : null,
      p_service_ids:      form.service_ids.length > 0 ? form.service_ids : null,
      p_purchase_types:   form.purchase_types.length > 0 ? form.purchase_types : null,
      p_min_amount_cents: form.min_amount_cents ? Math.round(parseFloat(form.min_amount_cents) * 100) : null,
      p_campaign_name:    form.campaign_name.trim() || null,
      p_is_active:        form.is_active,
      p_customer_type:    form.customer_type,
    });

    setSaving(false);
    if (error) {
      setSaveError(error.message);
    } else {
      queryClient.invalidateQueries({ queryKey: ['admin-coupons'] });
      setShowDialog(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    await supabase.rpc('delete_coupon', { p_id: id });
    queryClient.invalidateQueries({ queryKey: ['admin-coupons'] });
    setDeletingId(null);
  }

  async function handleReset(id: string) {
    setResettingId(id);
    await supabase.rpc('reset_coupon_uses', { p_id: id });
    queryClient.invalidateQueries({ queryKey: ['admin-coupons'] });
    setResettingId(null);
  }

  async function handleToggle(c: CouponRow) {
    await supabase.rpc('upsert_coupon', {
      p_id:               c.id,
      p_code:             c.code,
      p_discount_type:    c.discount_type,
      p_discount_value:   c.discount_value,
      p_currency:         c.currency,
      p_max_uses:         c.max_uses,
      p_valid_from:       c.valid_from,
      p_valid_to:         c.valid_to,
      p_course_ids:       c.course_ids,
      p_service_ids:      c.service_ids,
      p_purchase_types:   c.purchase_types,
      p_min_amount_cents: c.min_amount_cents,
      p_campaign_name:    c.campaign_name,
      p_is_active:        !c.is_active,
      p_customer_type:    c.customer_type ?? 'all',
    });
    queryClient.invalidateQueries({ queryKey: ['admin-coupons'] });
  }

  function formatDiscount(c: CouponRow) {
    if (c.discount_type === 'percent') return `${c.discount_value}%`;
    return new Intl.NumberFormat(localeFor(language), { style: 'currency', currency: c.currency ?? 'SEK', minimumFractionDigits: 0 }).format(c.discount_value / 100);
  }

  function formatValidity(c: CouponRow) {
    if (!c.valid_to) return t('coupons.noEnd');
    const to = new Date(c.valid_to);
    const date = to.toLocaleDateString(localeFor(language));
    if (to < new Date()) return t('coupons.expiredOn', { date });
    return t('coupons.until', { date });
  }

  return (
    <div className="space-y-5">
      {/* Dialog: create/edit */}
      <Dialog open={showDialog} onOpenChange={open => { if (!open) guard(() => setShowDialog(false)); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Target className="w-4 h-4 text-accent" />
              {editingCoupon ? t('coupons.edit') : t('coupons.new')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            {/* Kod */}
            <div className="space-y-1.5">
              <Label htmlFor="coupons-code" className="text-xs">{t('coupons.code')}</Label>
              <Input
                id="coupons-code"
                value={form.code}
                onChange={e => setForm(f => ({ ...f, code: e.target.value.toUpperCase() }))}
                placeholder={t('coupons.codePlaceholder')}
                disabled={!!editingCoupon}
                className="font-mono uppercase"
              />
              {editingCoupon && <p className="text-xs text-muted-foreground">{t('coupons.codeLocked')}</p>}
            </div>

            {/* Discount type + value */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="coupons-discount-type" className="text-xs">{t('coupons.discountType')}</Label>
                <select
                  id="coupons-discount-type"
                  value={form.discount_type}
                  onChange={e => setForm(f => ({ ...f, discount_type: e.target.value as 'percent' | 'fixed_amount' }))}
                  className="w-full h-9 rounded-md border border-input bg-background text-sm px-2 text-foreground"
                >
                  <option value="percent">{t('coupons.percent')}</option>
                  <option value="fixed_amount">{t('coupons.fixed')}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="coupons-percent-value" className="text-xs">
                  {form.discount_type === 'percent' ? t('coupons.percentValue') : t('coupons.amountValue')}
                </Label>
                <Input
                  id="coupons-percent-value"
                  type="number"
                  step={form.discount_type === 'percent' ? 1 : 0.01}
                  value={form.discount_value}
                  onChange={e => setForm(f => ({ ...f, discount_value: e.target.value }))}
                  placeholder={form.discount_type === 'percent' ? '20' : '50'}
                  min={1}
                  max={form.discount_type === 'percent' ? 100 : undefined}
                />
              </div>
            </div>

            {/* Max uses */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="coupons-max-uses" className="text-xs">{t('coupons.maxUses')}</Label>
                <Input
                  id="coupons-max-uses"
                  type="number"
                  value={form.max_uses}
                  onChange={e => setForm(f => ({ ...f, max_uses: e.target.value }))}
                  placeholder={t('cohorts.unlimited')}
                  min={1}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="coupons-min-amount" className="text-xs">{t('coupons.minAmount')}</Label>
                <Input
                  id="coupons-min-amount"
                  type="number"
                  value={form.min_amount_cents}
                  onChange={e => setForm(f => ({ ...f, min_amount_cents: e.target.value }))}
                  placeholder={t('coupons.noMinimum')}
                  min={0}
                />
              </div>
            </div>

            {/* Validity */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="coupons-valid-from" className="text-xs">{t('coupons.validFrom')}</Label>
                <input
                  id="coupons-valid-from"
                  type="datetime-local"
                  value={form.valid_from}
                  onChange={e => setForm(f => ({ ...f, valid_from: e.target.value }))}
                  className="w-full h-9 rounded-md border border-input bg-background text-sm px-2 text-foreground"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="coupons-valid-to" className="text-xs">{t('coupons.validTo')}</Label>
                <input
                  id="coupons-valid-to"
                  type="datetime-local"
                  value={form.valid_to}
                  onChange={e => setForm(f => ({ ...f, valid_to: e.target.value }))}
                  className="w-full h-9 rounded-md border border-input bg-background text-sm px-2 text-foreground"
                />
              </div>
            </div>

            {/* Course filter */}
            {courses.length > 0 && (
              <div className="space-y-1.5">
                <Label id="coupons-applies-courses" className="text-xs">{t('coupons.appliesCourses')}</Label>
                <div role="group" aria-labelledby="coupons-applies-courses" className="space-y-1.5 max-h-32 overflow-y-auto border border-border rounded-md p-2">
                  {courses.map(c => (
                    <label key={c.id} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.course_ids.includes(c.id)}
                        onChange={e => setForm(f => ({
                          ...f,
                          course_ids: e.target.checked
                            ? [...f.course_ids, c.id]
                            : f.course_ids.filter(id => id !== c.id),
                        }))}
                        className="rounded"
                      />
                      <span className="text-sm text-foreground">{c.title}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Service filter */}
            {services.length > 0 && (
              <div className="space-y-1.5">
                <Label id="coupons-applies-services" className="text-xs">{t('coupons.appliesServices')}</Label>
                <div role="group" aria-labelledby="coupons-applies-services" className="space-y-1.5 max-h-32 overflow-y-auto border border-border rounded-md p-2">
                  {services.map(s => (
                    <label key={s.id} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.service_ids.includes(s.id)}
                        onChange={e => setForm(f => ({
                          ...f,
                          service_ids: e.target.checked
                            ? [...f.service_ids, s.id]
                            : f.service_ids.filter(id => id !== s.id),
                        }))}
                        className="rounded"
                      />
                      <span className="text-sm text-foreground">{s.title}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Purchase type filter */}
            <div className="space-y-1.5">
              <Label id="coupons-applies-types" className="text-xs">{t('coupons.appliesTypes')}</Label>
              <div role="group" aria-labelledby="coupons-applies-types" className="flex flex-wrap gap-4">
                {[['course', t('users.modeCourse')], ['bundle', t('payments.bundle')], ['service', t('users.modeService')]].map(([val, label]) => (
                  <label key={val} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.purchase_types.includes(val)}
                      onChange={e => setForm(f => ({
                        ...f,
                        purchase_types: e.target.checked
                          ? [...f.purchase_types, val]
                          : f.purchase_types.filter(t => t !== val),
                      }))}
                      className="rounded"
                    />
                    <span className="text-sm text-foreground">{label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Customer type */}
            <div className="space-y-1.5">
              <Label htmlFor="coupons-applies-for" className="text-xs">{t('coupons.appliesFor')}</Label>
              <select
                id="coupons-applies-for"
                value={form.customer_type}
                onChange={e => setForm(f => ({ ...f, customer_type: e.target.value as 'all' | 'private' | 'company' }))}
                className="w-full h-9 rounded-md border border-input bg-background text-sm px-2 text-foreground"
              >
                <option value="all">{t('coupons.customerAll')}</option>
                <option value="private">{t('coupons.customerPrivate')}</option>
                <option value="company">{t('coupons.customerCompany')}</option>
              </select>
            </div>

            {/* Campaign name */}
            <div className="space-y-1.5">
              <Label htmlFor="coupons-campaign-name" className="text-xs">{t('coupons.campaignName')}</Label>
              <Input
                id="coupons-campaign-name"
                value={form.campaign_name}
                onChange={e => setForm(f => ({ ...f, campaign_name: e.target.value }))}
                placeholder={t('coupons.campaignPlaceholder')}
              />
            </div>

            {/* Aktiv-toggle */}
            <div className="flex items-center gap-3">
              <Label id="coupons-active" className="text-xs">{t('coupons.active')}</Label>
              <button
                aria-labelledby="coupons-active"
                type="button"
                role="switch"
                aria-checked={form.is_active}
                onClick={() => setForm(f => ({ ...f, is_active: !f.is_active }))}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${form.is_active ? 'bg-accent' : 'bg-input'}`}
              >
                <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${form.is_active ? 'translate-x-4' : 'translate-x-1'}`} />
              </button>
            </div>

            {saveError && (
              <p className="text-xs text-destructive bg-destructive/5 border border-destructive/20 rounded-md px-3 py-2">
                {saveError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => guard(() => setShowDialog(false))}>{t('common.cancel')}</Button>
            <Button disabled={saving || !form.code.trim() || !form.discount_value} onClick={handleSave}>
              {saving ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1.5" />}
              {editingCoupon ? t('common.saveChanges') : t('coupons.create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-foreground">{t('coupons.title')}</h3>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t('coupons.intro')}
          </p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus className="w-4 h-4 mr-1.5" />
          {t('coupons.new')}
        </Button>
      </div>

      {/* Table */}
      <div className="bg-card border border-border rounded-xl overflow-hidden card-shadow">
        {isLoading ? (
          <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : isError ? (
          <div className="text-center py-12 space-y-2">
            <p className="text-sm text-destructive font-medium">{t('coupons.loadError')}</p>
            <p className="text-xs text-muted-foreground font-mono">{(queryError as Error)?.message}</p>
          </div>
        ) : coupons.length === 0 ? (
          <div className="text-center py-12 space-y-2">
            <Target className="w-8 h-8 text-muted-foreground/30 mx-auto" />
            <p className="text-sm text-muted-foreground">{t('coupons.none')}</p>
            <Button size="sm" variant="outline" onClick={openCreate}>{t('coupons.createFirst')}</Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('coupons.colCode')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('coupons.colDiscount')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('coupons.colUses')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('coupons.colValidity')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('coupons.colCampaign')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('payments.statusLabel')}</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {coupons.map(c => {
                  const isExpired = c.valid_to ? new Date(c.valid_to) < new Date() : false;
                  const isMaxed   = c.max_uses != null && c.uses_count >= c.max_uses;
                  return (
                    <tr key={c.id} className="hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs font-semibold text-foreground bg-muted px-2 py-0.5 rounded">
                          {c.code}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-foreground">
                        {formatDiscount(c)}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {c.uses_count} / {c.max_uses != null ? c.max_uses : '∞'}
                        {isMaxed && <span className="ml-1.5 text-xs text-destructive">{t('coupons.usedUp')}</span>}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {formatValidity(c)}
                        {isExpired && <span className="ml-1.5 text-destructive">{t('coupons.expired')}</span>}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {c.campaign_name ?? '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border ${
                          c.is_active && !isExpired && !isMaxed
                            ? 'bg-success/10 text-success border-success/20'
                            : 'bg-muted text-muted-foreground border-border'
                        }`}>
                          {c.is_active && !isExpired && !isMaxed ? t('coupons.active') : t('coupons.inactive')}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm" variant="ghost"
                            className="h-7 text-xs text-muted-foreground hover:text-foreground"
                            onClick={() => openEdit(c)}
                            title={t('common.edit')}
                          >
                            <Edit className="w-3 h-3 mr-1" />
                            {t('common.edit')}
                          </Button>
                          <Button
                            size="sm" variant="ghost"
                            className={`h-7 text-xs ${c.is_active ? 'text-muted-foreground hover:text-amber-700' : 'text-muted-foreground hover:text-success'}`}
                            onClick={() => handleToggle(c)}
                            title={c.is_active ? t('coupons.deactivate') : t('coupons.activate')}
                          >
                            {c.is_active ? <EyeOff className="w-3 h-3 mr-1" /> : <Eye className="w-3 h-3 mr-1" />}
                            {c.is_active ? t('coupons.deactivate') : t('coupons.activate')}
                          </Button>
                          <Button
                            aria-label={`${t('coupons.resetCounter')}: ${c.code}`}
                            size="sm" variant="ghost"
                            className="h-7 text-xs text-muted-foreground hover:text-blue-600"
                            onClick={() => handleReset(c.id)}
                            disabled={resettingId === c.id}
                            title={t('coupons.resetCounter')}
                          >
                            {resettingId === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                          </Button>
                          <Button
                            aria-label={`${t('common.delete')}: ${c.code}`}
                            size="sm" variant="ghost"
                            className="h-7 text-xs text-muted-foreground hover:text-destructive"
                            onClick={() => handleDelete(c.id)}
                            disabled={deletingId === c.id}
                            title={t('common.delete')}
                          >
                            {deletingId === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
