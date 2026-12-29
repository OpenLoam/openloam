import { campaignPath } from '@/lib/blocks/paths';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { RichTextEditor } from '@/components/RichTextEditor';
import { MediaLibrary } from '@/components/MediaLibrary';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import {
  Plus, Edit, Trash2, Loader2, Copy, ExternalLink, Eye,
  Megaphone, Gift, Mail, BarChart3, Package, X, Image as ImageIcon, LayoutTemplate,
} from 'lucide-react';
import { PageEditor } from '@/components/admin/pages/PageEditor';
import { CampaignLinkButtons } from '@/components/admin/CampaignLinkButtons';
import { CampaignPageDialog } from '@/components/admin/CampaignPageDialog';
import { FreebieEnrollmentIssues } from '@/components/admin/FreebieEnrollmentIssues';
import { LeadConsentSummary } from '@/components/admin/LeadConsentSummary';
import { untilDone } from '@/lib/unsavedChanges';
import { duplicateCampaignPages, CAMPAIGN_PAGES_ADMIN_KEY } from '@/lib/campaignPagesAdmin';
import { useTranslation } from 'react-i18next';
import { fetchBlogMarks, isUnreadAiDraft } from '@/lib/aiDrafts';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { datetimeLocalToISO, toDatetimeLocal } from '@/lib/datetimeLocal';
import { isFutureLocal, scheduledState, suggestedSendAt } from '@/lib/scheduledEmail';
import type { PlaceholderKey } from '@/lib/emailPlaceholders';
import { EmailTemplates } from '@/components/admin/email/EmailTemplates';
import { PlaceholderList } from '@/components/admin/email/PlaceholderList';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { siteConfig } from '@/config/site';
import { useContentLanguages } from '@/hooks/useContentLanguages';
import { ContentLanguageTabs } from '@/components/admin/ContentLanguageTabs';
import { cleanTranslations, translationsPayload, type Translations } from '@/lib/contentTranslations';

// ─── Types ──────────────────────────────────────────────────────────────────

type CampaignStatus = 'draft' | 'scheduled' | 'active' | 'ended' | 'cancelled';

type CampaignRow = {
  id: string;
  name: string;
  slug: string;
  title: string;
  title_en: string | null;
  description: string | null;
  description_en: string | null;
  cover_image_url: string | null;
  coupon_id: string | null;
  coupon_code: string | null;
  starts_at: string;
  ends_at: string;
  status: CampaignStatus;
  auto_activate: boolean;
  freebie_type: string | null;
  freebie_title: string | null;
  item_count: number;
  email_count: number;
  lead_count: number;
  created_at: string;
  updated_at: string;
};

type CampaignItem = {
  id?: string;
  item_type: 'course' | 'service' | 'event' | 'blog_post';
  item_id: string;
  sort_order: number;
  custom_label: string;
  custom_label_en: string;
  translations?: Translations;
};

type CampaignEmail = {
  id?: string;
  subject: string;
  subject_en: string;
  html_body: string;
  html_body_en: string;
  translations?: Translations;
  send_at: string;
  recipient_type: 'all' | 'course_students' | 'service_buyers' | 'newsletter' | 'campaign_leads';
  /** 'info' (practical info, leads only, no consent required) or 'marketing' */
  purpose: 'info' | 'marketing';
  status?: string;
  /** The time as it was loaded, to tell a new time from one that has already passed. */
  saved_at?: string;
  /** The template last loaded into the email (not saved with it). */
  template?: { id: string; email_type: string } | null;
};

type CampaignForm = {
  name: string;
  slug: string;
  title: string;
  title_en: string;
  description: string;
  description_en: string;
  body: string;
  body_en: string;
  cover_image_url: string;
  video_url: string;
  coupon_id: string;
  starts_at: string;
  ends_at: string;
  status: CampaignStatus;
  auto_activate: boolean;
  freebie_type: '' | 'pdf' | 'course';
  freebie_file_url: string;
  freebie_course_id: string;
  freebie_title: string;
  freebie_title_en: string;
  freebie_description: string;
  freebie_description_en: string;
  translations?: Translations;
  freebie_cover_image_url: string;
  items: CampaignItem[];
  emails: CampaignEmail[];
};

type Analytics = {
  revenue_cents: number;
  purchases: number;
  coupon_uses: number;
  leads: number;
  conversion_rate: number;
};

function toSlug(str: string): string {
  return str
    .toLowerCase()
    .replace(/å/g, 'a').replace(/ä/g, 'a').replace(/ö/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/** Placeholders that have a value in a campaign email (no course, cohort or event of its own). */
const CAMPAIGN_PLACEHOLDERS: PlaceholderKey[] = ['name', 'first_name', 'site_name', 'blog_title', 'discord_url'];

const isWaiting = (e: CampaignEmail) => !e.status || e.status === 'pending';

function emptyForm(): CampaignForm {
  const now = new Date();
  const in7 = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  return {
    name: '',
    slug: '',
    title: '',
    title_en: '',
    description: '',
    description_en: '',
    body: '',
    body_en: '',
    cover_image_url: '',
    video_url: '',
    coupon_id: '',
    starts_at: toDatetimeLocal(now),
    ends_at: toDatetimeLocal(in7),
    status: 'draft',
    auto_activate: true,
    freebie_type: '',
    freebie_file_url: '',
    freebie_course_id: '',
    freebie_title: '',
    freebie_title_en: '',
    freebie_description: '',
    freebie_description_en: '',
    freebie_cover_image_url: '',
    items: [],
    emails: [],
  };
}

const STATUS_COLORS: Record<CampaignStatus, string> = {
  draft:     'bg-gray-100 text-gray-700',
  scheduled: 'bg-blue-100 text-blue-700',
  active:    'bg-green-100 text-green-700',
  ended:     'bg-amber-100 text-amber-800',
  cancelled: 'bg-red-100 text-red-700',
};

type ActiveSection = 'general' | 'coupon' | 'products' | 'freebie' | 'emails' | 'analytics';

// ─── Main component ─────────────────────────────────────────────────────────

export function CampaignsTab() {
  const { t } = useTranslation('kampanj');
  const { language } = useLanguage();
  const queryClient = useQueryClient();

  const [showDialog, setShowDialog] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CampaignForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  const content = useContentLanguages();
  // The campaign as it was loaded: shows whether the database has the translations column.
  const { guard, loaded: formLoaded } = useUnsavedForm(form, { open: showDialog });
  const [loaded, setLoaded] = useState<object | null>(null);
  const [activeSection, setActiveSection] = useState<ActiveSection>('general');
  const [statusFilter, setStatusFilter] = useState<CampaignStatus | 'all'>('all');
  const [mediaPickerFor, setMediaPickerFor] = useState<'cover' | 'freebie_cover' | 'freebie_file' | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  // The campaign page's block version: dialog per campaign and the editor in the tab.
  const [pagesFor, setPagesFor] = useState<CampaignRow | null>(null);
  const [editingPageId, setEditingPageId] = useState<string | null>(null);

  // ─── Data ──────────────────────────────────────────────────────────────

  const { data: campaigns = [], isLoading, error: campaignsError } = useQuery<CampaignRow[]>({
    queryKey: ['admin-campaigns'],
    queryFn: async () => {
      // Direct query against the table — more robust than an RPC for a list view
      const { data, error } = await supabase
        .from('campaigns')
        .select(`
          id, name, slug, title, title_en, description, description_en,
          cover_image_url, coupon_id, starts_at, ends_at, status,
          auto_activate, freebie_type, freebie_title, created_at, updated_at,
          coupons ( code )
        `)
        .order('created_at', { ascending: false });
      if (error) throw error;

      // Fetch counts separately (simple approach)
      return (data ?? []).map((c: Record<string, unknown>) => ({
        ...c,
        coupon_code: (c.coupons as { code: string } | null)?.code ?? null,
        item_count:  0,
        email_count: 0,
        lead_count:  0,
      })) as CampaignRow[];
    },
  });

  const { data: coupons = [] } = useQuery<{ id: string; code: string }[]>({
    queryKey: ['admin-coupons-list'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('coupons')
        .select('id, code')
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: courses = [] } = useQuery<{ id: string; title: string }[]>({
    queryKey: ['admin-courses-list'],
    queryFn: async () => {
      const { data, error } = await supabase.from('courses').select('id, title').order('title');
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: services = [] } = useQuery<{ id: string; title: string }[]>({
    queryKey: ['admin-services-list'],
    queryFn: async () => {
      const { data, error } = await supabase.from('services').select('id, title').order('title');
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: events = [] } = useQuery<{ id: string; title: string }[]>({
    queryKey: ['admin-events-list'],
    queryFn: async () => {
      const { data, error } = await supabase.from('events').select('id, title').order('title');
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: blogPosts = [] } = useQuery<{ id: string; title: string; unread: boolean }[]>({
    queryKey: ['admin-blog-list'],
    queryFn: async () => {
      const { data, error } = await supabase.from('blog_posts').select('id, title, is_published').order('title');
      if (error) throw error;
      const marks = await fetchBlogMarks();
      return (data ?? []).map((p) => ({ id: p.id, title: p.title, unread: isUnreadAiDraft(p, marks) }));
    },
  });
  // A campaign publishes its posts by itself: a draft from an AI assistant must have been opened and saved first.
  const readPosts = blogPosts.filter((p) => !p.unread);

  // ─── Open create/edit ─────────────────────────────────────────────

  async function openCreate() {
    setEditingId(null);
    setForm(emptyForm());
    setLoaded(null);
    content.setLang(null);
    setActiveSection('general');
    setAnalytics(null);
    formLoaded();
    setShowDialog(true);
  }

  async function openEdit(row: CampaignRow) {
    setEditingId(row.id);
    setActiveSection('general');
    setAnalytics(null);

    // Fetch full campaign data
    const { data, error } = await supabase.rpc('get_admin_campaign_detail', { p_id: row.id });
    if (error || !data) { toast.error(t('admin.toast.loadFailed')); return; }

    const d = data as Record<string, unknown>;
    setLoaded(d);
    content.setLang(null);
    const items = (d.items as CampaignItem[] | null) ?? [];
    const emails = (d.emails as CampaignEmail[] | null) ?? [];

    setForm({
      name:                    String(d.name ?? ''),
      slug:                    String(d.slug ?? ''),
      title:                   String(d.title ?? ''),
      title_en:                String(d.title_en ?? ''),
      description:             String(d.description ?? ''),
      description_en:          String(d.description_en ?? ''),
      body:                    String(d.body ?? ''),
      body_en:                 String(d.body_en ?? ''),
      cover_image_url:         String(d.cover_image_url ?? ''),
      video_url:               String(d.video_url ?? ''),
      coupon_id:               String(d.coupon_id ?? ''),
      starts_at:               toDatetimeLocal(new Date(d.starts_at as string)),
      ends_at:                 toDatetimeLocal(new Date(d.ends_at as string)),
      status:                  (d.status as CampaignStatus) ?? 'draft',
      auto_activate:           Boolean(d.auto_activate ?? true),
      freebie_type:            (d.freebie_type as '' | 'pdf' | 'course') ?? '',
      freebie_file_url:        String(d.freebie_file_url ?? ''),
      freebie_course_id:       String(d.freebie_course_id ?? ''),
      freebie_title:           String(d.freebie_title ?? ''),
      freebie_title_en:        String(d.freebie_title_en ?? ''),
      freebie_description:     String(d.freebie_description ?? ''),
      freebie_description_en:  String(d.freebie_description_en ?? ''),
      translations:            cleanTranslations(d.translations),
      freebie_cover_image_url: String(d.freebie_cover_image_url ?? ''),
      items: items.map(i => ({
        id: i.id,
        item_type: i.item_type,
        item_id: i.item_id,
        sort_order: i.sort_order,
        custom_label: i.custom_label ?? '',
        custom_label_en: i.custom_label_en ?? '',
        translations: i.translations,
      })),
      emails: emails.map(e => ({
        id: e.id,
        subject: e.subject ?? '',
        subject_en: e.subject_en ?? '',
        html_body: e.html_body ?? '',
        html_body_en: e.html_body_en ?? '',
        translations: e.translations,
        send_at: e.send_at ? toDatetimeLocal(new Date(e.send_at)) : '',
        saved_at: e.send_at ? toDatetimeLocal(new Date(e.send_at)) : undefined,
        recipient_type: (e.recipient_type ?? 'all') as CampaignEmail['recipient_type'],
        purpose: e.purpose === 'info' ? 'info' : 'marketing',
        status: e.status,
      })),
    });
    formLoaded();
    setShowDialog(true);
  }

  // ─── Save ────────────────────────────────────────────────────────────

  async function handleSave() {
    if (!form.name.trim() || !form.title.trim() || !form.slug.trim()) {
      toast.error(t('admin.toast.required'));
      return;
    }
    for (const [i, e] of form.emails.entries()) {
      if (!isWaiting(e)) continue;
      const problem = !e.subject.trim() || !e.html_body.trim() || !e.send_at ? 'incomplete'
        : e.send_at !== e.saved_at && !isFutureLocal(e.send_at) ? 'pastTime' : null;
      if (problem) {
        setActiveSection('emails');
        toast.error(t(`admin.emails.${problem}`, { n: i + 1 }));
        return;
      }
    }
    setSaving(true);
    try {
      const { translations } = translationsPayload(form.translations, loaded);
      const { data: newId, error } = await supabase.rpc('upsert_campaign', {
        p_id:                      editingId ?? undefined,
        p_name:                    form.name.trim(),
        p_slug:                    form.slug.trim(),
        p_title:                   form.title.trim(),
        p_title_en:                form.title_en.trim() || null,
        p_description:             form.description.trim() || null,
        p_description_en:          form.description_en.trim() || null,
        p_body:                    form.body || null,
        p_body_en:                 form.body_en || null,
        p_cover_image_url:         form.cover_image_url.trim() || null,
        p_video_url:               form.video_url.trim() || null,
        p_coupon_id:               form.coupon_id || null,
        p_starts_at:               datetimeLocalToISO(form.starts_at),
        p_ends_at:                 datetimeLocalToISO(form.ends_at),
        p_status:                  form.status,
        p_auto_activate:           form.auto_activate,
        p_freebie_type:            form.freebie_type || null,
        p_freebie_file_url:        form.freebie_file_url.trim() || null,
        p_freebie_course_id:       form.freebie_course_id || null,
        p_freebie_title:           form.freebie_title.trim() || null,
        p_freebie_title_en:        form.freebie_title_en.trim() || null,
        p_freebie_description:     form.freebie_description.trim() || null,
        p_freebie_description_en:  form.freebie_description_en.trim() || null,
        p_freebie_cover_image_url: form.freebie_cover_image_url.trim() || null,
        ...(translations ? { p_translations: translations } : {}),
      });
      if (error) throw error;

      const campaignId = (editingId ?? newId) as string;

      // Save items (send as a JS array, not a JSON string — Supabase serialises to jsonb)
      const { error: itemsErr } = await supabase.rpc('sync_campaign_items', {
        p_campaign_id: campaignId,
        p_items: form.items.map((item, i) => ({
          item_type:       item.item_type,
          item_id:         item.item_id,
          sort_order:      i,
          custom_label:    item.custom_label || null,
          custom_label_en: item.custom_label_en || null,
          translations:    cleanTranslations(item.translations),
        })),
      });
      if (itemsErr) throw itemsErr;

      // Save emails (pending only)
      const pendingEmails = form.emails.filter(isWaiting);
      const { error: emailsErr } = await supabase.rpc('sync_campaign_emails', {
        p_campaign_id: campaignId,
        p_emails: pendingEmails.map(e => ({
          // Keeps its identity: one that was sent while the form was open is not created again.
          ...(e.id ? { id: e.id } : {}),
          subject:        e.subject,
          subject_en:     e.subject_en || null,
          html_body:      e.html_body,
          html_body_en:   e.html_body_en || null,
          translations:   cleanTranslations(e.translations),
          send_at:        datetimeLocalToISO(e.send_at),
          recipient_type: e.recipient_type,
          // 'info' only to leads; the database forces the rest to marketing.
          purpose:        e.recipient_type === 'campaign_leads' ? e.purpose : 'marketing',
        })),
      });
      if (emailsErr) throw emailsErr;

      queryClient.invalidateQueries({ queryKey: ['admin-campaigns'] });
      setShowDialog(false);
      toast.success(editingId ? t('admin.toast.updated') : t('admin.toast.created'));
    } catch (err) {
      console.error(err);
      toast.error(t('admin.toast.error', { msg: String(err) }));
    } finally {
      setSaving(false);
    }
  }

  // ─── Delete ──────────────────────────────────────────────────────────

  async function handleDelete(id: string) {
    if (!window.confirm(t('admin.confirmDelete'))) return;
    const { error } = await supabase.rpc('delete_campaign', { p_id: id });
    if (error) { toast.error(t('admin.toast.deleteFailed')); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-campaigns'] });
    toast.success(t('admin.toast.deleted'));
  }

  // ─── Duplicate ────────────────────────────────────────────────────────

  async function handleDuplicate(row: CampaignRow) {
    const newSlug = row.slug + '-kopia-' + Date.now();
    const { data: newId, error } = await supabase.rpc('upsert_campaign', {
      p_name:     row.name + ' (kopia)',
      p_slug:     newSlug,
      p_title:    row.title + ' (kopia)',
      p_status:   'draft',
      p_starts_at: row.starts_at,
      p_ends_at:   row.ends_at,
    });
    if (error) { toast.error(t('admin.toast.duplicateFailed')); return; }
    // The campaign page's block version follows along as a draft.
    if (typeof newId === 'string') {
      const pageError = await duplicateCampaignPages(row.id, { id: newId, slug: newSlug });
      if (pageError) toast.error(t('admin.toast.duplicatePagesFailed', { message: pageError }));
    }
    queryClient.invalidateQueries({ queryKey: ['admin-campaigns'] });
    toast.success(t('admin.toast.duplicated'));
  }

  // ─── Analytics ────────────────────────────────────────────────────────

  async function loadAnalytics(id: string) {
    setLoadingAnalytics(true);
    const { data, error } = await supabase.rpc('get_campaign_analytics', { p_campaign_id: id });
    setLoadingAnalytics(false);
    if (error) { toast.error(t('admin.toast.statsFailed')); return; }
    setAnalytics(data as Analytics);
  }

  // ─── Item handling ───────────────────────────────────────────────────

  function addItem(type: CampaignItem['item_type'], id: string) {
    if (!id) return;
    if (form.items.some(i => i.item_type === type && i.item_id === id)) return;
    setForm(f => ({
      ...f,
      items: [...f.items, { item_type: type, item_id: id, sort_order: f.items.length, custom_label: '', custom_label_en: '' }],
    }));
  }

  function removeItem(index: number) {
    setForm(f => ({ ...f, items: f.items.filter((_, i) => i !== index) }));
  }

  // ─── Email handling ──────────────────────────────────────────────────

  function addEmail() {
    setForm(f => ({
      ...f,
      emails: [...f.emails, {
        subject: '', subject_en: '', html_body: '', html_body_en: '',
        send_at: toDatetimeLocal(suggestedSendAt()),
        recipient_type: 'newsletter',
        purpose: 'marketing',
      }],
    }));
  }

  function removeEmail(index: number) {
    setForm(f => ({ ...f, emails: f.emails.filter((_, i) => i !== index) }));
  }

  function updateEmail(index: number, patch: Partial<CampaignEmail> | ((email: CampaignEmail) => CampaignEmail)) {
    setForm(f => ({
      ...f,
      emails: f.emails.map((e, i) => i !== index ? e : typeof patch === 'function' ? patch(e) : { ...e, ...patch }),
    }));
  }

  // ─── Filter ───────────────────────────────────────────────────────────

  const filtered = statusFilter === 'all'
    ? campaigns
    : campaigns.filter(c => c.status === statusFilter);

  // ─── Render: item name ────────────────────────────────────────────────

  function getItemName(item: CampaignItem): string {
    const lists: Record<string, { id: string; title: string }[]> = {
      course: courses, service: services, event: events, blog_post: blogPosts,
    };
    return lists[item.item_type]?.find(x => x.id === item.item_id)?.title ?? item.item_id;
  }

  // ─── Render: section buttons ──────────────────────────────────────────

  const sections: { key: ActiveSection; label: string; icon: React.ReactNode }[] = [
    { key: 'general',   label: t('admin.sections.general'),   icon: <Megaphone className="w-4 h-4" /> },
    { key: 'coupon',    label: t('admin.sections.coupon'),     icon: <Package className="w-4 h-4" /> },
    { key: 'products',  label: t('admin.sections.products'),   icon: <Package className="w-4 h-4" /> },
    { key: 'freebie',   label: t('admin.sections.freebie'),    icon: <Gift className="w-4 h-4" /> },
    { key: 'emails',    label: t('admin.sections.emails'),     icon: <Mail className="w-4 h-4" /> },
    ...(editingId && (form.status === 'active' || form.status === 'ended')
      ? [{ key: 'analytics' as ActiveSection, label: t('admin.sections.analytics'), icon: <BarChart3 className="w-4 h-4" /> }]
      : []),
  ];

  // ─── JSX ──────────────────────────────────────────────────────────────

  if (editingPageId) {
    return (
      <PageEditor
        pageId={editingPageId}
        onClose={() => {
          setEditingPageId(null);
          queryClient.invalidateQueries({ queryKey: [CAMPAIGN_PAGES_ADMIN_KEY] });
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Top row ── */}
      <div className="flex items-center justify-between">
        <div className="flex gap-2 flex-wrap">
          {(['all', 'draft', 'scheduled', 'active', 'ended', 'cancelled'] as const).map(s => (
            <button
              key={s}
              aria-pressed={statusFilter === s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1 rounded-full text-sm font-medium transition-colors ${
                statusFilter === s
                  ? 'bg-primary text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {s === 'all' ? t('admin.filterAll') : t(`admin.status.${s}`)}
            </button>
          ))}
        </div>
        <Button onClick={openCreate} size="sm" className="gap-1">
          <Plus className="w-4 h-4" /> {t('admin.createCampaign')}
        </Button>
      </div>

      {/* ── List ── */}
      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      ) : campaignsError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-700">
          <p className="font-semibold mb-1">{t('admin.listError')}</p>
          <p className="font-mono text-xs opacity-80">{String(campaignsError)}</p>
          <p className="mt-2 text-xs text-destructive">{t('admin.listErrorHint')}</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <Megaphone className="w-10 h-10 mx-auto mb-2 opacity-30" />
          <p>{t('admin.noCampaigns')}</p>
        </div>
      ) : (
        <div className="rounded-lg border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
              <tr>
                <th className="px-4 py-3 text-left">{t('admin.columns.name')}</th>
                <th className="px-4 py-3 text-left">{t('admin.columns.status')}</th>
                <th className="px-4 py-3 text-left hidden md:table-cell">{t('admin.columns.period')}</th>
                <th className="px-4 py-3 text-center hidden md:table-cell">{t('admin.columns.items')}</th>
                <th className="px-4 py-3 text-center hidden md:table-cell">{t('admin.columns.leads')}</th>
                <th className="px-4 py-3 text-right">{t('admin.columns.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.map(row => (
                <tr key={row.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <div className="font-medium">{row.name}</div>
                    {row.coupon_code && (
                      <div className="text-xs text-muted-foreground mt-0.5">{t('admin.couponLabel', { code: row.coupon_code })}</div>
                    )}
                    {row.freebie_type && (
                      <div className="text-xs text-indigo-500 mt-0.5 flex items-center gap-1">
                        <Gift className="w-3 h-3" /> {row.freebie_type === 'pdf' ? t('admin.freebieBadge.pdf') : t('admin.freebieBadge.course')}
                      </div>
                    )}
                    <CampaignLinkButtons name={row.name} slug={row.slug} />
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_COLORS[row.status]}`}>
                      {t(`admin.status.${row.status}`)}
                    </span>
                  </td>
                  <td className="px-4 py-3 hidden md:table-cell text-muted-foreground text-xs">
                    <div>{format(new Date(row.starts_at), 'dd/MM/yy HH:mm')}</div>
                    <div>→ {format(new Date(row.ends_at), 'dd/MM/yy HH:mm')}</div>
                  </td>
                  <td className="px-4 py-3 text-center hidden md:table-cell text-gray-600">
                    {row.item_count}
                  </td>
                  <td className="px-4 py-3 text-center hidden md:table-cell text-gray-600">
                    {row.lead_count}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <Button aria-label={`${t('admin.editCampaign')}: ${row.name}`} variant="ghost" size="icon" className="w-7 h-7" onClick={() => openEdit(row)} title={t('admin.editCampaign')}>
                        <Edit className="w-3.5 h-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="w-7 h-7" onClick={() => setPagesFor(row)} title={t('admin.page.button')}>
                        <LayoutTemplate className="w-3.5 h-3.5" /><span className="sr-only">{t('admin.page.button')}</span>
                      </Button>
                      <Button aria-label={`${t('admin.duplicateCampaign')}: ${row.name}`} variant="ghost" size="icon" className="w-7 h-7" onClick={() => untilDone(handleDuplicate(row))} title={t('admin.duplicateCampaign')}>
                        <Copy className="w-3.5 h-3.5" />
                      </Button>
                      <a
                        href={`${campaignPath(row.slug, language)}?preview=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center w-7 h-7 rounded hover:bg-gray-100 text-amber-800 dark:text-amber-400"
                        title={t('admin.preview')}
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </a>
                      {row.status === 'active' && (
                        <a
                          href={campaignPath(row.slug, language)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center w-7 h-7 rounded hover:bg-gray-100 text-muted-foreground"
                          title={t('admin.viewLandingPage')}
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <Button aria-label={`${t('admin.deleteCampaign')}: ${row.name}`} variant="ghost" size="icon" className="w-7 h-7 text-red-500 hover:text-red-600" onClick={() => handleDelete(row.id)} title={t('admin.deleteCampaign')}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CampaignPageDialog
        campaign={pagesFor}
        onClose={() => setPagesFor(null)}
        onEdit={(id) => { setPagesFor(null); setEditingPageId(id); }}
      />

      {/* ── MediaLibrary ── */}
      <MediaLibrary
        open={mediaPickerFor !== null}
        onClose={() => setMediaPickerFor(null)}
        onSelect={(url) => {
          if (mediaPickerFor === 'cover')         setForm(f => ({ ...f, cover_image_url: url }));
          if (mediaPickerFor === 'freebie_cover') setForm(f => ({ ...f, freebie_cover_image_url: url }));
          if (mediaPickerFor === 'freebie_file')  setForm(f => ({ ...f, freebie_file_url: url }));
          setMediaPickerFor(null);
        }}
      />

      {/* ── Edit/create dialog ── */}
      <Dialog open={showDialog} onOpenChange={open => { if (!open) guard(() => setShowDialog(false)); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-primary" />
              {editingId ? t('admin.editCampaign') : t('admin.createCampaign')}
            </DialogTitle>
          </DialogHeader>

          {/* ── Sektion-nav ── */}
          <div className="flex gap-1 flex-wrap border-b pb-2">
            {sections.map(s => (
              <button
                key={s.key}
                aria-pressed={activeSection === s.key}
                onClick={() => {
                  setActiveSection(s.key);
                  if (s.key === 'analytics' && editingId) loadAnalytics(editingId);
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium transition-colors ${
                  activeSection === s.key
                    ? 'bg-primary text-white'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {s.icon}{s.label}
              </button>
            ))}
          </div>

          {/* ─────────────── SECTION: General ──────────────────────── */}
          {activeSection === 'general' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label htmlFor="campaigns-name">{t('admin.fields.name')} *</Label>
                  <Input
                    id="campaigns-name"
                    value={form.name}
                    placeholder={t('admin.fields.namePlaceholder')}
                    onChange={e => {
                      const name = e.target.value;
                      setForm(f => ({
                        ...f, name,
                        slug: f.slug || toSlug(name),
                      }));
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="campaigns-slug">{t('admin.fields.slug')} *</Label>
                  <Input
                    id="campaigns-slug"
                    value={form.slug}
                    placeholder={t('admin.fields.slugPlaceholder')}
                    onChange={e => setForm(f => ({ ...f, slug: e.target.value }))}
                  />
                </div>
              </div>

              <ContentLanguageTabs content={content} />

              <div className="space-y-1">
                <Label htmlFor="campaign-title">{t('admin.fields.title')} *</Label>
                <Input
                  id="campaign-title"
                  lang={content.lang}
                  value={content.read(form, 'title')}
                  placeholder={content.fallback(form, 'title')}
                  onChange={e => {
                    const value = e.target.value;
                    setForm(f => {
                      const next = content.write(f, 'title', value);
                      return { ...next, slug: f.slug || toSlug(next.title) };
                    });
                  }}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="campaign-description">{t('admin.fields.description')}</Label>
                <Textarea id="campaign-description" rows={2} lang={content.lang} value={content.read(form, 'description')} placeholder={content.fallback(form, 'description')}
                  onChange={e => { const value = e.target.value; setForm(f => content.write(f, 'description', value)); }} />
              </div>

              <div className="space-y-1">
                <Label id="campaigns-body">{t('admin.fields.body')}</Label>
                <RichTextEditor labelledBy="campaigns-body" key={content.lang} linkLanguage={content.lang} content={content.read(form, 'body')} onChange={v => setForm(f => content.write(f, 'body', v))} />
              </div>

              {/* Cover image */}
              <div className="space-y-1">
                <Label htmlFor="campaigns-cover">{t('admin.fields.coverImage')}</Label>
                <div className="flex gap-2 items-start">
                  {form.cover_image_url && (
                    <img src={form.cover_image_url} alt="" className="w-20 h-14 object-cover rounded border" />
                  )}
                  <div className="flex-1 space-y-1">
                    <Input
                      id="campaigns-cover"
                      value={form.cover_image_url}
                      placeholder="https://..."
                      onChange={e => setForm(f => ({ ...f, cover_image_url: e.target.value }))}
                    />
                    <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => setMediaPickerFor('cover')}>
                      <ImageIcon className="w-3.5 h-3.5" /> {t('admin.pickImage')}
                    </Button>
                  </div>
                </div>
              </div>

              {/* Video (optional) */}
              <div className="space-y-1">
                <Label htmlFor="campaigns-video">{t('admin.fields.video')}</Label>
                <Input
                  id="campaigns-video"
                  value={form.video_url}
                  placeholder={t('admin.fields.videoPlaceholder')}
                  onChange={e => setForm(f => ({ ...f, video_url: e.target.value }))}
                />
                <p className="text-xs text-muted-foreground">{t('admin.fields.videoHint')}</p>
              </div>

              {/* Datum + status */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label htmlFor="campaigns-starts-at">{t('admin.fields.startsAt')}</Label>
                  <Input id="campaigns-starts-at" type="datetime-local" value={form.starts_at} onChange={e => setForm(f => ({ ...f, starts_at: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="campaigns-ends-at">{t('admin.fields.endsAt')}</Label>
                  <Input id="campaigns-ends-at" type="datetime-local" value={form.ends_at} onChange={e => setForm(f => ({ ...f, ends_at: e.target.value }))} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label htmlFor="campaigns-status">{t('admin.fields.status')}</Label>
                  <Select value={form.status} onValueChange={v => setForm(f => ({ ...f, status: v as CampaignStatus }))}>
                    <SelectTrigger id="campaigns-status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(['draft','scheduled','active','ended','cancelled'] as const).map(s => (
                        <SelectItem key={s} value={s}>{t(`admin.status.${s}`)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-3 pt-6">
                  <Switch
                    id="auto-activate"
                    checked={form.auto_activate}
                    onCheckedChange={v => setForm(f => ({ ...f, auto_activate: v }))}
                  />
                  <Label htmlFor="auto-activate" className="cursor-pointer">
                    <div>{t('admin.fields.autoActivate')}</div>
                    <div className="text-xs text-muted-foreground font-normal">{t('admin.fields.autoActivateDesc')}</div>
                  </Label>
                </div>
              </div>
            </div>
          )}

          {/* ─────────────── SECTION: Coupon ───────────────────────── */}
          {activeSection === 'coupon' && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {t('admin.couponSectionHint')}
              </p>
              <div className="space-y-1">
                <Label htmlFor="campaigns-coupon">{t('admin.fields.coupon')}</Label>
                <Select
                  value={form.coupon_id || 'none'}
                  onValueChange={v => setForm(f => ({ ...f, coupon_id: v === 'none' ? '' : v }))}
                >
                  <SelectTrigger id="campaigns-coupon">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('admin.fields.noCoupon')}</SelectItem>
                    {coupons.map(c => (
                      <SelectItem key={c.id} value={c.id}>{c.code}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {form.coupon_id && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
                  <strong>{t('admin.couponCode')}</strong> {coupons.find(c => c.id === form.coupon_id)?.code} {t('admin.couponPublicHint')}
                </div>
              )}
            </div>
          )}

          {/* ─────────────── SECTION: Products ────────────────────── */}
          {activeSection === 'products' && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t('admin.items.sectionDesc')}</p>
              {form.items.length > 0 && <ContentLanguageTabs content={content} />}

              {/* Existing items */}
              {form.items.length > 0 && (
                <div className="space-y-2">
                  {form.items.map((item, i) => (
                    <div key={i} className="flex items-center gap-2 p-2 rounded border bg-gray-50">
                      <Badge variant="outline" className="text-xs shrink-0">
                        {t(`admin.items.${item.item_type === 'blog_post' ? 'blogPost' : item.item_type}`)}
                      </Badge>
                      <span className="text-sm flex-1 truncate">{getItemName(item)}</span>
                      <Input
                        aria-label={`${t('admin.items.labelPlaceholder')}: ${getItemName(item)}`}
                        className="w-28 h-7 text-xs"
                        placeholder={content.fallback(item, 'custom_label') || t('admin.items.labelPlaceholder')}
                        lang={content.lang}
                        value={content.read(item, 'custom_label')}
                        onChange={e => setForm(f => ({
                          ...f,
                          items: f.items.map((it, j) => j === i ? content.write(it, 'custom_label', e.target.value) : it),
                        }))}
                      />
                      <Button aria-label={`${t('admin.items.removeItem')}: ${getItemName(item)}`} title={t('admin.items.removeItem')} variant="ghost" size="icon" className="w-6 h-6 text-red-500 shrink-0" onClick={() => removeItem(i)}>
                        <X className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {/* Add */}
              <div className="grid grid-cols-2 gap-2">
                {([
                  { type: 'course' as const, list: courses, label: t('admin.items.selectCourse') },
                  { type: 'service' as const, list: services, label: t('admin.items.selectService') },
                  { type: 'event' as const, list: events, label: t('admin.items.selectEvent') },
                  { type: 'blog_post' as const, list: readPosts, label: t('admin.items.selectBlogPost') },
                ]).map(({ type, list, label }) => (
                  <div key={type} className="space-y-1">
                    <Label htmlFor={`campaigns-item-${type}`} className="text-xs text-muted-foreground">{t(`admin.items.${type === 'blog_post' ? 'blogPost' : type}`)}</Label>
                    <div className="flex gap-1">
                      <Select onValueChange={v => addItem(type, v)}>
                        <SelectTrigger id={`campaigns-item-${type}`} className="h-8 text-xs"><SelectValue placeholder={label} /></SelectTrigger>
                        <SelectContent>
                          {list.filter(x => !form.items.some(i => i.item_type === type && i.item_id === x.id)).map(x => (
                            <SelectItem key={x.id} value={x.id}>{x.title}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {type === 'blog_post' && readPosts.length < blogPosts.length && (
                      <p className="text-xs text-muted-foreground">{t('admin.items.unreadDrafts')}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ─────────────── SECTION: Freebie ──────────────────────── */}
          {activeSection === 'freebie' && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t('admin.freebie.sectionDesc')}</p>

              <div className="space-y-1">
                <Label htmlFor="campaigns-type">{t('admin.freebie.type')}</Label>
                <Select
                  value={form.freebie_type || 'none'}
                  onValueChange={v => setForm(f => ({ ...f, freebie_type: v === 'none' ? '' : v as 'pdf' | 'course' }))}
                >
                  <SelectTrigger id="campaigns-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('admin.freebie.none')}</SelectItem>
                    <SelectItem value="pdf">{t('admin.freebie.pdf')}</SelectItem>
                    <SelectItem value="course">{t('admin.freebie.course')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {form.freebie_type === 'pdf' && (
                <div className="space-y-1">
                  <Label htmlFor="campaigns-freebie-file">{t('admin.freebie.file')}</Label>
                  <div className="flex gap-2 items-start">
                    <div className="flex-1 space-y-1">
                      <Input
                        id="campaigns-freebie-file"
                        value={form.freebie_file_url}
                        placeholder="https://..."
                        onChange={e => setForm(f => ({ ...f, freebie_file_url: e.target.value }))}
                      />
                      <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => setMediaPickerFor('freebie_file')}>
                        <ImageIcon className="w-3.5 h-3.5" /> {t('admin.freebie.selectFile')}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {form.freebie_type === 'course' && (
                <div className="space-y-1">
                  <Label htmlFor="campaigns-course-select">{t('admin.freebie.courseSelect')}</Label>
                  <Select
                    value={form.freebie_course_id || 'none'}
                    onValueChange={v => setForm(f => ({ ...f, freebie_course_id: v === 'none' ? '' : v }))}
                  >
                    <SelectTrigger id="campaigns-course-select"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('admin.freebie.courseSelect')}</SelectItem>
                      {courses.map(c => (
                        <SelectItem key={c.id} value={c.id}>{c.title}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {form.freebie_type && (
                <>
                  <ContentLanguageTabs content={content} />
                  <div className="space-y-1">
                    <Label htmlFor="freebie-title">{t('admin.freebie.title')}</Label>
                    <Input id="freebie-title" lang={content.lang} value={content.read(form, 'freebie_title')} placeholder={content.fallback(form, 'freebie_title')}
                      onChange={e => { const value = e.target.value; setForm(f => content.write(f, 'freebie_title', value)); }} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="freebie-description">{t('admin.freebie.description')}</Label>
                    <Textarea id="freebie-description" rows={2} lang={content.lang} value={content.read(form, 'freebie_description')} placeholder={content.fallback(form, 'freebie_description')}
                      onChange={e => { const value = e.target.value; setForm(f => content.write(f, 'freebie_description', value)); }} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="campaigns-freebie-cover">{t('admin.freebie.coverImage')}</Label>
                    <div className="flex gap-2 items-start">
                      {form.freebie_cover_image_url && (
                        <img src={form.freebie_cover_image_url} alt="" className="w-20 h-14 object-cover rounded border" />
                      )}
                      <div className="flex-1 space-y-1">
                        <Input
                          id="campaigns-freebie-cover"
                          value={form.freebie_cover_image_url}
                          placeholder="https://..."
                          onChange={e => setForm(f => ({ ...f, freebie_cover_image_url: e.target.value }))}
                        />
                        <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => setMediaPickerFor('freebie_cover')}>
                          <ImageIcon className="w-3.5 h-3.5" /> {t('admin.pickImage')}
                        </Button>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {form.slug.trim() && (
                <div className="space-y-1 rounded-md border bg-gray-50 p-3">
                  <Label htmlFor="campaigns-cal-webhook">{t('admin.calWebhook')}</Label>
                  <div className="flex gap-2">
                    <Input
                      id="campaigns-cal-webhook"
                      readOnly
                      className="font-mono text-xs"
                      value={`${siteConfig.supabase.url}/functions/v1/cal-webhook?campaign=${encodeURIComponent(form.slug.trim())}`}
                      onFocus={e => e.currentTarget.select()}
                    />
                    <Button
                      aria-label={t('admin.copy')}
                      type="button"
                      variant="outline"
                      size="icon"
                      title={t('admin.copy')}
                      onClick={() => {
                        navigator.clipboard.writeText(`${siteConfig.supabase.url}/functions/v1/cal-webhook?campaign=${encodeURIComponent(form.slug.trim())}`);
                        toast.success(t('admin.toast.webhookCopied'));
                      }}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t('admin.calWebhookHint')}{' '}
                    {t('admin.calWebhookConsent')} <code>newsletter</code>. {t('admin.calWebhookConfirm')}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ─────────────── SECTION: Emails ─────────────────────────── */}
          {activeSection === 'emails' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-sm text-muted-foreground">
                  <p>{t('admin.emails.sectionDesc')}</p>
                  {form.status === 'draft' && <p className="text-amber-800">{t('admin.emails.draftHint')}</p>}
                </div>
                <Button variant="outline" size="sm" className="gap-1" onClick={addEmail}>
                  <Plus className="w-3.5 h-3.5" /> {t('admin.emails.addEmail')}
                </Button>
              </div>

              {form.emails.length === 0 && (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  <Mail className="w-8 h-8 mx-auto mb-2 opacity-30" />
                  {t('admin.emails.none')}
                </div>
              )}

              {form.emails.some(isWaiting) && <ContentLanguageTabs content={content} />}

              {form.emails.map((email, i) => (
                <div key={i} className={`rounded-lg border p-4 space-y-3 ${!isWaiting(email) ? 'bg-muted/40' : ''}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">{t('admin.emails.emailN', { n: i + 1 })}{!isWaiting(email) && ` · ${email.subject}`}</span>
                    <div className="flex items-center gap-2">
                      {email.status && <EmailStateBadge email={email} />}
                      {isWaiting(email) && (
                        <Button aria-label={`${t('admin.items.removeItem')}: ${t('admin.emails.emailN', { n: i + 1 })}`} title={t('admin.items.removeItem')} variant="ghost" size="icon" className="w-6 h-6 text-red-500" onClick={() => removeEmail(i)}>
                          <X className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                  {isWaiting(email) && (
                    <>
                      <details>
                        <summary className="text-sm font-medium cursor-pointer">{t('admin.emails.templates')}</summary>
                        <div className="pt-2">
                          <EmailTemplates
                            current={{
                              subject: email.subject, subject_en: email.subject_en, html: email.html_body, html_en: email.html_body_en,
                              // A campaign email has no mail type; a loaded template keeps its own.
                              email_type: email.template?.email_type ?? (email.purpose === 'info' ? 'kursinfo' : 'marknadsforing'),
                            }}
                            activeId={email.template?.id ?? null}
                            onApply={tpl => updateEmail(i, {
                              subject: tpl.subject, subject_en: tpl.subject_en, html_body: tpl.html, html_body_en: tpl.html_en,
                              template: { id: tpl.id, email_type: tpl.email_type },
                            })}
                            onActiveChange={id => { if (id === null) updateEmail(i, { template: null }); }}
                          />
                        </div>
                      </details>
                      <div className="space-y-1">
                        <Label htmlFor={`campaigns-email-${i}-subject`} className="text-xs">{t('admin.emails.subject')}</Label>
                        <Input
                          id={`campaigns-email-${i}-subject`}
                          className="h-8 text-sm"
                          lang={content.lang}
                          value={content.read(email, 'subject')}
                          placeholder={content.fallback(email, 'subject')}
                          onChange={e => updateEmail(i, content.write(email, 'subject', e.target.value))}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label htmlFor={`campaigns-email-${i}-send-at`} className="text-xs">{t('admin.emails.sendAt')}</Label>
                          <Input
                            id={`campaigns-email-${i}-send-at`}
                            type="datetime-local"
                            className="h-8 text-sm"
                            value={email.send_at}
                            onChange={e => updateEmail(i, { send_at: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`campaigns-email-${i}-recipient-type`} className="text-xs">{t('admin.emails.recipientType')}</Label>
                          <Select
                            value={email.recipient_type}
                            onValueChange={v => updateEmail(i, { recipient_type: v as CampaignEmail['recipient_type'] })}
                          >
                            <SelectTrigger id={`campaigns-email-${i}-recipient-type`} className="h-8 text-sm"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {(['all','newsletter','course_students','service_buyers','campaign_leads'] as const).map(rt => (
                                <SelectItem key={rt} value={rt}>{t(`admin.emails.recipientTypes.${rt}`)}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      {email.recipient_type === 'campaign_leads' ? (
                        <div className="space-y-1">
                          <Label htmlFor={`campaigns-email-${i}-purpose`} className="text-xs">{t('admin.emails.purpose')}</Label>
                          <Select
                            value={email.purpose}
                            onValueChange={v => updateEmail(i, { purpose: v as CampaignEmail['purpose'] })}
                          >
                            <SelectTrigger id={`campaigns-email-${i}-purpose`} className="h-8 text-sm"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {(['marketing', 'info'] as const).map(p => (
                                <SelectItem key={p} value={p}>{t(`admin.emails.purposes.${p}`)}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <p className="text-xs text-muted-foreground">
                            {email.purpose === 'info' ? t('admin.emails.purposeHintInfo') : t('admin.emails.purposeHintMarketing')}
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">{t('admin.emails.consentHint')}</p>
                      )}
                      <div className="space-y-1">
                        <Label id={`campaigns-email-${i}-body`} className="text-xs">{t('admin.emails.body')}</Label>
                        <RichTextEditor
                          labelledBy={`campaigns-email-${i}-body`}
                          key={content.lang}
                          linkLanguage={content.lang}
                          absoluteLinks
                          content={content.read(email, 'html_body')}
                          onChange={v => updateEmail(i, cur => content.write(cur, 'html_body', v))}
                        />
                      </div>
                      <PlaceholderList keys={CAMPAIGN_PLACEHOLDERS} />
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* ─────────────── SECTION: Analysis ───────────────────────── */}
          {activeSection === 'analytics' && (
            <div className="space-y-4">
              {loadingAnalytics ? (
                <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
              ) : analytics ? (
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  {[
                    { label: t('admin.analytics.revenue'), value: t('admin:common.amountKr', { amount: (analytics.revenue_cents / 100).toLocaleString(localeFor(language)) }) },
                    { label: t('admin.analytics.purchases'), value: analytics.purchases },
                    { label: t('admin.analytics.couponUses'), value: analytics.coupon_uses },
                    { label: t('admin.analytics.leads'), value: analytics.leads },
                    { label: t('admin.analytics.conversionRate'), value: `${analytics.conversion_rate}%` },
                  ].map(stat => (
                    <div key={stat.label} className="rounded-lg border p-4">
                      <div className="text-xs text-muted-foreground mb-1">{stat.label}</div>
                      <div className="text-2xl font-bold text-gray-900">{stat.value}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  <BarChart3 className="w-8 h-8 mx-auto mb-2 opacity-30" />
                  {t('admin.analytics.loadingAnalytics')}
                </div>
              )}
              {editingId && <LeadConsentSummary campaignId={editingId} />}
              {editingId && form.freebie_type === 'course' && <FreebieEnrollmentIssues campaignId={editingId} />}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => guard(() => setShowDialog(false))}>{t('admin.cancel')}</Button>
            <Button onClick={handleSave} disabled={saving} className="gap-1">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {editingId ? t('admin.saveChanges') : t('admin.createCampaign')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Waiting, missed, sent … (an email that is not saved yet has no state). */
function EmailStateBadge({ email }: { email: CampaignEmail }) {
  const { t } = useTranslation('kampanj');
  const state = scheduledState(email);
  return <Badge variant={state === 'missed' || state === 'failed' ? 'destructive' : 'secondary'} className="text-xs">{t(`admin.emails.states.${state}`)}</Badge>;
}
