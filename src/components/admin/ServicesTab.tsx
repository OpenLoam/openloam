import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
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
  DndContext, closestCenter, KeyboardSensor, PointerSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates,
  useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Plus, Edit, Trash2, Loader2, GripVertical, Copy, Home, Image as ImageIcon } from 'lucide-react';
import { siteConfig } from '@/config/site';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { useContentLanguages } from '@/hooks/useContentLanguages';
import { ContentLanguageTabs, NameInEachLanguage } from '@/components/admin/ContentLanguageTabs';
import { translationsPayload, type Translations } from '@/lib/contentTranslations';
import { fetchMeetingLinks } from '@/lib/meetingLinks';
import { SERVICE_COLUMNS } from '@/lib/publicColumns';
import { deletePurchasableItem } from '@/lib/purchasedItemDeletion';
import { DeletionBlockedDialog, type BlockedDeletion } from '@/components/admin/DeletionBlockedDialog';

// ─── Types ─────────────────────────────────────────────────────────────────────

type ServiceCategory = {
  id: string;
  name: string;
  name_en: string | null;
  translations?: Translations;
  slug: string;
  description: string | null;
  sort_order: number;
};

type Service = {
  id: string;
  title: string;
  title_en: string | null;
  slug: string;
  description: string | null;
  description_en: string | null;
  body: string | null;
  body_en: string | null;
  translations?: Translations;
  service_type: 'coaching' | 'workshop' | 'package' | null;
  category_id: string | null;
  price_cents: number | null;
  currency: string;
  duration_minutes: number | null;
  max_participants: number | null;
  is_published: boolean;
  show_on_homepage: boolean;
  cover_image_url: string | null;
  booking_url: string | null;
  cal_link_company: string | null;
  price_company_cents: number | null;
  video_embed_url: string | null;
  allow_multiple_purchases: boolean;
  sort_order: number;
};

type ServiceForm = Omit<Service, 'id'>;

// ─── Helper functions ───────────────────────────────────────────────────────────

function toSlug(str: string): string {
  return str
    .toLowerCase()
    .replace(/å/g, 'a').replace(/ä/g, 'a').replace(/ö/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

const emptyForm = (): ServiceForm => ({
  title: '',
  title_en: '',
  slug: '',
  description: '',
  description_en: '',
  body: '',
  body_en: '',
  service_type: null,
  category_id: null,
  price_cents: null,
  currency: 'SEK',
  duration_minutes: null,
  max_participants: null,
  is_published: false,
  show_on_homepage: false,
  cover_image_url: '',
  booking_url: '',
  cal_link_company: '',
  price_company_cents: null,
  video_embed_url: '',
  allow_multiple_purchases: false,
  sort_order: 0,
});

// ─── Drag-sortable category row ────────────────────────────────────────────────

function SortableCategoryRow({
  cat,
  onEdit,
  onDelete,
}: {
  cat: ServiceCategory;
  onEdit: (cat: ServiceCategory) => void;
  onDelete: (cat: ServiceCategory) => void;
}) {
  const { t } = useTranslation('admin');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: cat.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="bg-card border border-border rounded-lg px-4 py-3 flex items-center gap-3"
    >
      <button
        aria-label={`${t('common.move')}: ${cat.name}`}
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground touch-none"
        type="button"
      >
        <GripVertical className="w-4 h-4" />
      </button>
      <span className="flex-1 font-medium text-foreground">{cat.name}</span>
      <Button aria-label={`${t('services.editCategory')}: ${cat.name}`} title={t('services.editCategory')} variant="ghost" size="sm" onClick={() => onEdit(cat)}>
        <Edit className="w-4 h-4" />
      </Button>
      <Button
        aria-label={`${t('services.deleteCategory')}: ${cat.name}`} title={t('services.deleteCategory')}
        variant="ghost"
        size="sm"
        className="text-destructive hover:text-destructive"
        onClick={() => onDelete(cat)}
      >
        <Trash2 className="w-4 h-4" />
      </Button>
    </div>
  );
}

// ─── Drag-sortable service row ─────────────────────────────────────────────────

function SortableServiceRow({
  service,
  onEdit,
  onDelete,
  onDuplicate,
  onTogglePublished,
  onToggleHomepage,
}: {
  service: Service;
  onEdit: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onTogglePublished: () => void;
  onToggleHomepage: () => void;
}) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: service.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="bg-card border border-border rounded-xl px-5 py-4 flex items-center gap-4"
    >
      <button
        aria-label={`${t('common.move')}: ${service.title}`}
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground touch-none shrink-0"
        type="button"
      >
        <GripVertical className="w-4 h-4" />
      </button>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-foreground truncate">{service.title}</span>
          {service.is_published ? (
            <Badge className="bg-accent/10 text-accent border-0 text-xs shrink-0">{t('common.published')}</Badge>
          ) : (
            <Badge variant="outline" className="text-xs shrink-0 text-muted-foreground">{t('common.draft')}</Badge>
          )}
          {service.show_on_homepage && (
            <Badge variant="secondary" className="text-xs shrink-0 flex items-center gap-1">
              <Home className="w-3 h-3" />{t('pageContent.sections.index')}
            </Badge>
          )}
        </div>
        {service.price_cents != null && (
          <span className="text-sm text-muted-foreground">
            {(service.price_cents / 100).toLocaleString(localeFor(language))} {service.currency}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <Button
          aria-label={`${service.show_on_homepage ? t('services.removeFromHome') : t('services.showOnHome')}: ${service.title}`}
          variant="ghost"
          size="sm"
          onClick={onToggleHomepage}
          title={service.show_on_homepage ? t('services.removeFromHome') : t('services.showOnHome')}
          className={service.show_on_homepage ? 'text-accent' : 'text-muted-foreground'}
        >
          <Home className="w-4 h-4" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onTogglePublished}
          title={service.is_published ? t('services.unpublish') : t('services.publish')}
          className="text-xs"
        >
          {service.is_published ? t('services.unpublishShort') : t('services.publishShort')}
        </Button>
        <Button aria-label={`${t('services.duplicate')}: ${service.title}`} variant="ghost" size="sm" onClick={onDuplicate} title={t('services.duplicate')}>
          <Copy className="w-4 h-4" />
        </Button>
        <Button aria-label={`${t('services.edit')}: ${service.title}`} title={t('services.edit')} variant="ghost" size="sm" onClick={onEdit}>
          <Edit className="w-4 h-4" />
        </Button>
        <Button
          aria-label={`${t('services.delete')}: ${service.title}`} title={t('services.delete')}
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          onClick={onDelete}
        >
          <Trash2 className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

export function ServicesTab() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();

  // Service dialog
  const [showDialog, setShowDialog] = useState(false);
  const [editingService, setEditingService] = useState<Service | null>(null);
  const [form, setForm] = useState<ServiceForm>(emptyForm());
  const content = useContentLanguages();
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<Service | null>(null);
  const [deleting, setDeleting] = useState(false);
  // A service that has purchases can't be deleted: the database refuses and the dialog says why.
  const [blocked, setBlocked] = useState<(BlockedDeletion & { service: Service }) | null>(null);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const deleteButtonRef = useRef<HTMLElement | null>(null);
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);

  // Category handling
  const serviceForm = useUnsavedForm(form, { open: showDialog });
  const [newCatName, setNewCatName] = useState('');
  const [savingCat, setSavingCat] = useState(false);
  const [editingCat, setEditingCat] = useState<ServiceCategory | null>(null);
  const catForm = useUnsavedForm(editingCat, { open: !!editingCat });
  const [deleteCatConfirm, setDeleteCatConfirm] = useState<ServiceCategory | null>(null);

  // DnD sensors
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // ── Data ────────────────────────────────────────────────────────────────────

  const { data: categories = [], isLoading: catsLoading } = useQuery({
    queryKey: ['admin-service-categories'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('service_categories')
        .select('*')
        .order('sort_order');
      if (error) throw error;
      return data as ServiceCategory[];
    },
  });

  const { data: services = [], isLoading: servicesLoading } = useQuery({
    queryKey: ['admin-services'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('services')
        .select(SERVICE_COLUMNS)
        .order('sort_order');
      if (error) throw error;
      // Must not be left out quietly: the form would then save empty links.
      const links = await fetchMeetingLinks('service');
      return (data ?? []).map((s) => ({
        ...s, booking_url: links.get(s.id)?.url ?? null, cal_link_company: links.get(s.id)?.companyUrl ?? null,
      })) as Service[];
    },
  });

  const isLoading = catsLoading || servicesLoading;

  // Grouping: one group per category + an "Uncategorised" group last
  const grouped = [
    ...categories.map((cat) => ({
      key: cat.id,
      label: cat.name,
      items: services.filter((s) => s.category_id === cat.id),
    })),
    {
      key: '__uncategorized__',
      label: t('services.uncategorized'),
      items: services.filter((s) => s.category_id === null),
    },
  ];

  // ── Category functions ─────────────────────────────────────────────────────

  async function addCategory() {
    if (!newCatName.trim()) return;
    setSavingCat(true);
    const { error } = await supabase.from('service_categories').insert({
      name: newCatName.trim(),
      slug: toSlug(newCatName),
      sort_order: categories.length,
    });
    setSavingCat(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-service-categories'] });
    setNewCatName('');
  }

  function startEditCat(cat: ServiceCategory) {
    setEditingCat(cat);
    catForm.loaded();
  }

  async function saveEditCat() {
    if (!editingCat || !editingCat.name.trim()) return;
    const { error } = await supabase
      .from('service_categories')
      .update({
        name: editingCat.name.trim(),
        name_en: editingCat.name_en?.trim() || null,
        slug: toSlug(editingCat.name),
        ...translationsPayload(editingCat.translations, editingCat),
      })
      .eq('id', editingCat.id);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-service-categories'] });
    setEditingCat(null);
  }

  async function deleteCategory(cat: ServiceCategory) {
    await supabase.from('service_categories').delete().eq('id', cat.id);
    queryClient.invalidateQueries({ queryKey: ['admin-service-categories'] });
    queryClient.invalidateQueries({ queryKey: ['admin-services'] });
    setDeleteCatConfirm(null);
  }

  async function reorderCategories(orderedIds: string[]) {
    await Promise.all(
      orderedIds.map((id, index) =>
        supabase.from('service_categories').update({ sort_order: index }).eq('id', id),
      ),
    );
    queryClient.invalidateQueries({ queryKey: ['admin-service-categories'] });
  }

  // ── Service functions ───────────────────────────────────────────────────────

  function openNew() {
    setEditingService(null);
    setForm(emptyForm());
    content.setLang(null);
    serviceForm.loaded();
    setShowDialog(true);
  }

  function openEdit(service: Service) {
    setEditingService(service);
    setForm({
      title: service.title,
      title_en: service.title_en ?? '',
      slug: service.slug,
      description: service.description ?? '',
      description_en: service.description_en ?? '',
      body: service.body ?? '',
      body_en: service.body_en ?? '',
      translations: service.translations,
      service_type: service.service_type,
      category_id: service.category_id,
      price_cents: service.price_cents,
      currency: service.currency,
      duration_minutes: service.duration_minutes,
      max_participants: service.max_participants,
      is_published: service.is_published,
      show_on_homepage: service.show_on_homepage,
      cover_image_url: service.cover_image_url ?? '',
      booking_url: service.booking_url ?? '',
      cal_link_company: service.cal_link_company ?? '',
      price_company_cents: service.price_company_cents ?? null,
      video_embed_url: service.video_embed_url ?? '',
      allow_multiple_purchases: service.allow_multiple_purchases ?? false,
      sort_order: service.sort_order,
    });
    content.setLang(null);
    serviceForm.loaded();
    setShowDialog(true);
  }

  async function handleSave() {
    setSaving(true);
    try {
      const { translations, ...fields } = form;
      const payload = {
        ...fields,
        ...translationsPayload(translations, editingService),
        title_en: form.title_en || null,
        description: form.description || null,
        description_en: form.description_en || null,
        body: form.body || null,
        body_en: form.body_en || null,
        cover_image_url: form.cover_image_url || null,
        booking_url: form.booking_url || null,
        cal_link_company: form.cal_link_company || null,
        price_company_cents: form.price_company_cents ?? null,
        video_embed_url: form.video_embed_url || null,
        category_id: form.category_id || null,
        updated_at: new Date().toISOString(),
      };
      if (editingService) {
        const { error } = await supabase.from('services').update(payload).eq('id', editingService.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('services').insert(payload);
        if (error) throw error;
      }
      queryClient.invalidateQueries({ queryKey: ['admin-services'] });
      setShowDialog(false);
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(service: Service) {
    setDeleting(true);
    const result = await deletePurchasableItem('services', service.id);
    setDeleting(false);
    setDeleteConfirm(null);
    queryClient.invalidateQueries({ queryKey: ['admin-services'] });
    if (result.status === 'blocked') {
      setBlocked({ kind: 'service', title: service.title, isPublished: !!service.is_published, reason: result.reason, returnTo: deleteButtonRef.current, service });
      setBlockedOpen(true);
    } else if (result.status === 'not_deleted') toast.error(t('deletionBlocked.service.notDeleted'));
    else if (result.status === 'error') toast.error(t('deletionBlocked.service.failed', { msg: result.message || t('common.unknownError') }));
  }

  async function togglePublished(service: Service) {
    await supabase.from('services').update({ is_published: !service.is_published }).eq('id', service.id);
    queryClient.invalidateQueries({ queryKey: ['admin-services'] });
  }

  async function toggleHomepage(service: Service) {
    await supabase.from('services').update({ show_on_homepage: !service.show_on_homepage }).eq('id', service.id);
    queryClient.invalidateQueries({ queryKey: ['admin-services'] });
  }

  async function duplicateService(service: Service) {
    const { id: _id, ...rest } = service;
    const copy: Omit<Service, 'id'> = {
      ...rest,
      title: t('services.copyOf', { title: service.title }),
      slug: `${service.slug}-kopia-${Date.now()}`,
      is_published: false,
      show_on_homepage: false,
      sort_order: services.length,
    };
    await supabase.from('services').insert(copy);
    queryClient.invalidateQueries({ queryKey: ['admin-services'] });
  }

  async function reorderServices(orderedIds: string[]) {
    await Promise.all(
      orderedIds.map((id, index) =>
        supabase.from('services').update({ sort_order: index }).eq('id', id),
      ),
    );
    queryClient.invalidateQueries({ queryKey: ['admin-services'] });
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* ── Categories ─────────────────────────────────────────────────────── */}
      <section>
        <h2 className="text-base font-semibold text-foreground mb-4">{t('services.categories')}</h2>

        {/* Add category */}
        <div className="flex gap-2 mb-4">
          <Input
            aria-label={t('services.newCategory')}
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder={t('services.newCategory')}
            className="max-w-xs"
            onKeyDown={(e) => { if (e.key === 'Enter') addCategory(); }}
          />
          <Button onClick={addCategory} disabled={savingCat || !newCatName.trim()} size="sm">
            {savingCat ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
            {t('common.add')}
          </Button>
        </div>

        {categories.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('services.noCategories')}</p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={(event: DragEndEvent) => {
              const { active, over } = event;
              if (over && active.id !== over.id) {
                const oldIndex = categories.findIndex((c) => c.id === active.id);
                const newIndex = categories.findIndex((c) => c.id === over.id);
                reorderCategories(arrayMove(categories, oldIndex, newIndex).map((c) => c.id));
              }
            }}
          >
            <SortableContext items={categories.map((c) => c.id)} strategy={verticalListSortingStrategy}>
              <div className="space-y-2">
                {categories.map((cat) => (
                  <SortableCategoryRow
                    key={cat.id}
                    cat={cat}
                    onEdit={startEditCat}
                    onDelete={(c) => setDeleteCatConfirm(c)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </section>

      {/* ── Services ──────────────────────────────────────────────────────── */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-foreground">{t('tabs.tjanster')}</h2>
          <Button onClick={openNew} size="sm">
            <Plus className="w-4 h-4 mr-2" />
            {t('services.new')}
          </Button>
        </div>

        {services.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">
            {t('services.none')}
          </p>
        ) : (
          <div className="space-y-8">
            {grouped.map((group) => {
              if (group.items.length === 0) return null;
              return (
                <div key={group.key}>
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                    {group.label}
                  </h3>
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={(event: DragEndEvent) => {
                      const { active, over } = event;
                      if (over && active.id !== over.id) {
                        const oldIndex = group.items.findIndex((s) => s.id === active.id);
                        const newIndex = group.items.findIndex((s) => s.id === over.id);
                        reorderServices(
                          arrayMove(group.items, oldIndex, newIndex).map((s) => s.id),
                        );
                      }
                    }}
                  >
                    <SortableContext
                      items={group.items.map((s) => s.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="space-y-2">
                        {group.items.map((service) => (
                          <SortableServiceRow
                            key={service.id}
                            service={service}
                            onEdit={() => openEdit(service)}
                            onDelete={() => {
                              deleteButtonRef.current = document.activeElement as HTMLElement | null;
                              setDeleteConfirm(service);
                            }}
                            onDuplicate={() => duplicateService(service)}
                            onTogglePublished={() => togglePublished(service)}
                            onToggleHomepage={() => toggleHomepage(service)}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Skapa/redigera-dialog ─────────────────────────────────────────── */}
      <Dialog open={showDialog} onOpenChange={(open) => { if (!open) serviceForm.guard(() => setShowDialog(false)); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingService ? t('services.edit') : t('services.new')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">

            <ContentLanguageTabs content={content} />

            <div className="space-y-1">
              <Label htmlFor="service-title">{t('services.titleLabel')}</Label>
              <Input
                id="service-title"
                lang={content.lang}
                value={content.read(form, 'title')}
                onChange={(e) => {
                  const value = e.target.value;
                  setForm((f) => {
                    const next = content.write(f, 'title', value);
                    return { ...next, slug: editingService || next.title === f.title ? f.slug : toSlug(next.title) };
                  });
                }}
                placeholder={content.fallback(form, 'title')}
              />
            </div>

            {/* Slug + Category */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label htmlFor="services-slug">{t('common.slug')}</Label>
                <Input
                  id="services-slug"
                  value={form.slug}
                  onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                  placeholder={t('services.slugPlaceholder')}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="services-category">{t('services.category')}</Label>
                <Select
                  value={form.category_id ?? '__none__'}
                  onValueChange={(v) => setForm((f) => ({ ...f, category_id: v === '__none__' ? null : v }))}
                >
                  <SelectTrigger id="services-category">
                    <SelectValue placeholder={t('services.noCategory')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">{t('services.noCategory')}</SelectItem>
                    {categories.map((cat) => (
                      <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="service-description">{t('services.shortDesc')}</Label>
              <Textarea
                id="service-description"
                lang={content.lang}
                value={content.read(form, 'description')}
                onChange={(e) => { const value = e.target.value; setForm((f) => content.write(f, 'description', value)); }}
                rows={2}
                placeholder={content.fallback(form, 'description') || t('services.shortDescPlaceholder')}
              />
            </div>

            <div className="space-y-2">
              <Label id="services-body">{t('services.body')}</Label>
              <RichTextEditor
                labelledBy="services-body"
                key={`body-${content.lang}`}
                linkLanguage={content.lang}
                content={content.read(form, 'body')}
                onChange={(value) => setForm((f) => content.write(f, 'body', value))}
              />
            </div>

            {/* Price, currency, duration */}
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1">
                <Label htmlFor="services-price-private">{t('services.pricePrivate')}</Label>
                <Input
                  id="services-price-private"
                  type="number"
                  value={form.price_cents ?? ''}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      price_cents: e.target.value ? parseInt(e.target.value) : null,
                    }))
                  }
                  placeholder={t('services.pricePlaceholder')}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="services-price-company">{t('services.priceCompany')}</Label>
                <Input
                  id="services-price-company"
                  type="number"
                  value={form.price_company_cents ?? ''}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      price_company_cents: e.target.value ? parseInt(e.target.value) : null,
                    }))
                  }
                  placeholder={t('services.pricePlaceholder')}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="services-duration">{t('services.duration')}</Label>
                <Input
                  id="services-duration"
                  type="number"
                  value={form.duration_minutes ?? ''}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      duration_minutes: e.target.value ? parseInt(e.target.value) : null,
                    }))
                  }
                  placeholder="60"
                />
              </div>
            </div>
            {/* Valuta */}
            <div className="space-y-1">
              <Label htmlFor="services-currency">{t('services.currency')}</Label>
              <Input
                id="services-currency"
                value={form.currency}
                onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value }))}
                className="w-24"
              />
            </div>

            {/* Max participants */}
            <div className="space-y-1">
              <Label htmlFor="services-max-participants">{t('services.maxParticipants')}</Label>
              <Input
                id="services-max-participants"
                type="number"
                value={form.max_participants ?? ''}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    max_participants: e.target.value ? parseInt(e.target.value) : null,
                  }))
                }
                placeholder={t('services.maxParticipantsPlaceholder')}
              />
            </div>

            {/* Cover image via media library */}
            <div className="space-y-1">
              <Label htmlFor="services-cover">{t('services.cover')}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="services-cover"
                  value={form.cover_image_url ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, cover_image_url: e.target.value }))}
                  placeholder={t('services.coverPlaceholder')}
                  className="flex-1"
                />
                <Button
                  aria-label={t('common.pickFromMedia')}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0 px-2.5"
                  onClick={() => setMediaPickerOpen(true)}
                  title={t('common.pickFromMedia')}
                >
                  <ImageIcon className="w-4 h-4" />
                </Button>
              </div>
              {form.cover_image_url && (
                <img
                  src={form.cover_image_url}
                  alt={t('common.preview')}
                  className="mt-1 h-24 w-full object-cover rounded-lg border border-border"
                />
              )}
            </div>

            {/* Video embed URL */}
            <div className="space-y-1">
              <Label htmlFor="services-video">{t('services.video')}</Label>
              <Input
                id="services-video"
                value={form.video_embed_url ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, video_embed_url: e.target.value }))}
                placeholder={t('services.videoPlaceholder')}
              />
              <p className="text-xs text-muted-foreground">
                {t('services.videoHint')}
              </p>
            </div>

            {/* Booking links */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label htmlFor="services-cal-private">{t('services.calPrivate')}</Label>
                <Input
                  id="services-cal-private"
                  value={form.booking_url ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, booking_url: e.target.value }))}
                  placeholder={`${siteConfig.bookingUrl}/...`}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="services-cal-company">{t('services.calCompany')}</Label>
                <Input
                  id="services-cal-company"
                  value={form.cal_link_company ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, cal_link_company: e.target.value }))}
                  placeholder={`${siteConfig.bookingUrl}/...`}
                />
              </div>
            </div>

            {/* Published + Start page + Multiple purchases */}
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-8">
                <div className="flex items-center gap-3">
                  <Switch
                    id="services-published"
                    checked={form.is_published}
                    onCheckedChange={(v) => setForm((f) => ({ ...f, is_published: v }))}
                  />
                  <Label htmlFor="services-published">{t('common.published')}</Label>
                </div>
                <div className="flex items-center gap-3">
                  <Switch
                    id="services-show-on-home"
                    checked={form.show_on_homepage}
                    onCheckedChange={(v) => setForm((f) => ({ ...f, show_on_homepage: v }))}
                  />
                  <Label htmlFor="services-show-on-home">{t('services.showOnHome')}</Label>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Switch
                  id="services-multiple-purchases"
                  checked={form.allow_multiple_purchases}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, allow_multiple_purchases: v }))}
                />
                <div>
                  <Label htmlFor="services-multiple-purchases">{t('services.multiplePurchases')}</Label>
                  <p className="text-xs text-muted-foreground">{t('services.multiplePurchasesHint')}</p>
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => serviceForm.guard(() => setShowDialog(false))}>{t('common.cancel')}</Button>
            <Button onClick={handleSave} disabled={saving || !form.title || !form.slug}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mediabibliotek-picker */}
      <MediaLibrary
        open={mediaPickerOpen}
        onClose={() => setMediaPickerOpen(false)}
        onSelect={(url) => {
          setForm((f) => ({ ...f, cover_image_url: url }));
          setMediaPickerOpen(false);
        }}
      />

      {/* ── Edit category dialog ─────────────────────────────────────── */}
      <Dialog open={!!editingCat} onOpenChange={(open) => { if (!open) catForm.guard(() => setEditingCat(null)); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('services.editCategory')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {editingCat && <NameInEachLanguage id="category-name" value={editingCat} onChange={(value) => setEditingCat(value)} onEnter={saveEditCat} />}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => catForm.guard(() => setEditingCat(null))}>{t('common.cancel')}</Button>
            <Button onClick={saveEditCat} disabled={!editingCat?.name.trim()}>{t('common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete confirmation (service) ────────────────────────────────── */}
      <Dialog open={!!deleteConfirm} onOpenChange={(open) => { if (!open && !deleting) setDeleteConfirm(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              {t('services.delete')}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t('users.confirmDeletePrefix')} <strong>{deleteConfirm?.title}</strong>? {t('common.cannotUndo')}
          </p>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setDeleteConfirm(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" disabled={deleting} onClick={() => deleteConfirm && handleDelete(deleteConfirm)}>
              {deleting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DeletionBlockedDialog
        blocked={blocked}
        open={blockedOpen}
        onClose={() => setBlockedOpen(false)}
        onEdit={() => { if (blocked) openEdit(blocked.service); }}
      />

      {/* ── Delete confirmation (category) ─────────────────────────────── */}
      <Dialog open={!!deleteCatConfirm} onOpenChange={(open) => { if (!open) setDeleteCatConfirm(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              {t('services.deleteCategory')}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t('services.confirmDeleteCategory')} <strong>{deleteCatConfirm?.name}</strong>?{' '}
            {t('services.confirmDeleteCategoryHint')}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteCatConfirm(null)}>{t('common.cancel')}</Button>
            <Button
              variant="destructive"
              onClick={() => deleteCatConfirm && deleteCategory(deleteCatConfirm)}
            >
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
