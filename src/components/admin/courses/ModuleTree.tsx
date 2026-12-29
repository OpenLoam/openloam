import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Plus, Edit, Trash2, Eye, EyeOff, ChevronDown, ChevronRight, GripVertical, Check, Loader2, ExternalLink, Copy, MessageSquare, Clock, Target } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import { CopyError, duplicateLesson } from '@/lib/courseExport/duplicate';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import type { LessonForEdit } from './types';

export function SortableModule({
  mod, expandedModule, setExpandedModule, onNewLesson, onDuplicate, duplicateDisabled, onDelete, onDeleteLesson, onEditLesson,
}: {
  mod: Tables<'modules'> & { lesson_count: number; preview_count: number; available_after_days?: number | null; available_from?: string | null; send_reminder_email?: boolean | null; goals_enabled?: boolean | null };
  expandedModule: string | null;
  setExpandedModule: (id: string | null) => void;
  onNewLesson: () => void;
  onDuplicate: () => void;
  /** While a module is being duplicated: a second copy would be placed from outdated positions. */
  duplicateDisabled?: boolean;
  onDelete: () => void;
  onDeleteLesson: (id: string) => void;
  onEditLesson: (lesson: LessonForEdit) => void;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: mod.id });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 };
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(mod.title);
  const [saving, setSaving] = useState(false);
  const [showDrip, setShowDrip] = useState(false);
  const [dripDays, setDripDays] = useState<string>(mod.available_after_days != null ? String(mod.available_after_days) : '');
  const [dripFrom, setDripFrom] = useState<string>(mod.available_from ? mod.available_from.substring(0, 10) : '');
  const [savingDrip, setSavingDrip] = useState(false);
  const [dripReminder, setDripReminder] = useState<boolean>(mod.send_reminder_email ?? false);
  const [showGoal, setShowGoal] = useState(false);
  const [goalsEnabled, setGoalsEnabled] = useState<boolean>(mod.goals_enabled ?? false);
  const [savingGoal, setSavingGoal] = useState(false);

  // Written in the row itself: lost when the course is folded or the tab changed.
  useUnsavedGuard((editing && title.trim() !== mod.title.trim()) || (showDrip && (
    dripDays !== (mod.available_after_days != null ? String(mod.available_after_days) : '')
    || dripFrom !== (mod.available_from ? mod.available_from.substring(0, 10) : '')
    || dripReminder !== (mod.send_reminder_email ?? false))), 'module-row');

  const hasDrip = mod.available_after_days != null || mod.available_from != null;
  const allPreview = mod.lesson_count > 0 && mod.preview_count === mod.lesson_count;
  const [savingPreview, setSavingPreview] = useState(false);

  // Quick pick: make all of the module's lessons previewable (or remove)
  const togglePreview = async () => {
    setSavingPreview(true);
    await supabase.from('lessons').update({ is_free_preview: !allPreview }).eq('module_id', mod.id);
    setSavingPreview(false);
    queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
    queryClient.invalidateQueries({ queryKey: ['admin-lessons', mod.id] });
  };

  const saveTitle = async () => {
    if (!title.trim() || title === mod.title) { setEditing(false); return; }
    setSaving(true);
    await supabase.from('modules').update({ title: title.trim() }).eq('id', mod.id);
    setSaving(false);
    setEditing(false);
    queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
  };

  const saveDrip = async () => {
    setSavingDrip(true);
    await supabase.from('modules').update({
      available_after_days: dripDays !== '' ? parseInt(dripDays) : null,
      available_from: dripFrom ? new Date(dripFrom + 'T00:00:00').toISOString() : null,
      send_reminder_email: dripReminder,
    }).eq('id', mod.id);
    setSavingDrip(false);
    setShowDrip(false);
    queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
  };

  return (
    <div ref={setNodeRef} style={style} className="bg-card border border-border rounded-lg overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3">
        <button
          aria-label={t('module.lessonsOf', { title: mod.title })} aria-expanded={expandedModule === mod.id}
          onClick={() => setExpandedModule(expandedModule === mod.id ? null : mod.id)}
          className="text-muted-foreground hover:text-foreground transition-colors"
        >
          {expandedModule === mod.id ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        <button aria-label={`${t('common.move')}: ${mod.title}`} {...attributes} {...listeners} className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground touch-none">
          <GripVertical className="w-4 h-4" />
        </button>
        <div className="flex-1 min-w-0">
          {editing ? (
            <div className="flex items-center gap-2">
              <Input
                aria-label={t('moduleDialog.title')}
                autoFocus
                value={title}
                onChange={e => setTitle(e.target.value)}
                className="h-7 text-sm py-0"
                onKeyDown={e => { if (e.key === 'Enter') saveTitle(); if (e.key === 'Escape') { setTitle(mod.title); setEditing(false); } }}
              />
              <Button aria-label={t('common.save')} title={t('common.save')} size="sm" className="h-7 text-xs px-2" onClick={saveTitle} disabled={saving}>
                {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
              </Button>
            </div>
          ) : (
            <>
              <p className="text-sm font-medium text-foreground truncate">{mod.title}</p>
              <p className="text-xs text-muted-foreground">
                {t('module.lessonCount', { count: mod.lesson_count })}
                {hasDrip && <span className="ml-2 text-amber-800 dark:text-amber-400">· {t('module.dripActive')}</span>}
                {mod.preview_count > 0 && (
                  <span className="ml-2 text-sky-700 dark:text-sky-400">· {allPreview ? t('module.previewAll') : t('module.previewSome', { count: mod.preview_count })}</span>
                )}
              </p>
            </>
          )}
        </div>
        <Button aria-label={`${t('module.rename')}: ${mod.title}`} variant="ghost" size="sm" className="h-7 w-7 p-0" title={t('module.rename')} aria-expanded={editing} onClick={() => setEditing(!editing)}>
          <Edit className="w-3.5 h-3.5" />
        </Button>
        <Button
          aria-label={`${t('module.dripSettings')}: ${mod.title}`}
          variant="ghost"
          size="sm"
          className={`h-7 w-7 p-0 ${hasDrip || showDrip ? 'text-amber-800 dark:text-amber-400' : ''}`}
          title={t('module.dripSettings')}
          aria-expanded={showDrip}
          onClick={() => setShowDrip(!showDrip)}
        >
          <Clock className="w-3.5 h-3.5" />
        </Button>
        <Button
          aria-label={`${allPreview ? t('module.previewOff') : t('module.previewOn')}: ${mod.title}`}
          variant="ghost"
          size="sm"
          className={`h-7 w-7 p-0 ${allPreview ? 'text-sky-700 dark:text-sky-400' : ''}`}
          title={allPreview
            ? t('module.previewOff')
            : t('module.previewOn')}
          disabled={savingPreview || mod.lesson_count === 0}
          onClick={togglePreview}
        >
          {savingPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : allPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </Button>
        <Button
          aria-label={`${t('module.goals')}: ${mod.title}`}
          variant="ghost"
          size="sm"
          className={`h-7 w-7 p-0 ${goalsEnabled || showGoal ? 'text-accent' : ''}`}
          title={t('module.goals')}
          aria-expanded={showGoal}
          onClick={() => setShowGoal(!showGoal)}
        >
          <Target className="w-3.5 h-3.5" />
        </Button>
        <Button variant="outline" size="sm" onClick={onNewLesson}>
          <Plus className="w-3.5 h-3.5 mr-1" />
          {t('module.newLesson')}
        </Button>
        <Button aria-label={`${t('module.duplicate')}: ${mod.title}`} variant="ghost" size="sm" title={t('module.duplicate')} disabled={duplicateDisabled} onClick={onDuplicate}>
          <Copy className="w-3.5 h-3.5" />
        </Button>
        <Button aria-label={`${t('module.delete')}: ${mod.title}`} title={t('module.delete')} variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onDelete}>
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>
      {showDrip && (
        <div className="border-t border-border px-4 py-3 bg-muted/30 space-y-3">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('module.dripTitle')}</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor={`drip-days-${mod.id}`} className="text-xs">{t('module.dripDays')}</Label>
              <Input
                id={`drip-days-${mod.id}`}
                type="number"
                min="0"
                placeholder={t('module.dripDaysPlaceholder')}
                value={dripDays}
                onChange={e => setDripDays(e.target.value)}
                className="h-8 text-sm"
              />
              <p className="text-xs text-muted-foreground">{t('module.dripDaysHint')}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`drip-from-${mod.id}`} className="text-xs">{t('module.dripFrom')}</Label>
              <Input
                id={`drip-from-${mod.id}`}
                type="date"
                value={dripFrom}
                onChange={e => setDripFrom(e.target.value)}
                className="h-8 text-sm"
              />
              <p className="text-xs text-muted-foreground">{t('module.dripFromHint')}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <Checkbox
              id={`reminder-${mod.id}`}
              checked={dripReminder}
              onCheckedChange={(v) => setDripReminder(!!v)}
            />
            <Label htmlFor={`reminder-${mod.id}`} className="text-xs cursor-pointer">
              {t('module.dripReminder')}
            </Label>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={saveDrip} disabled={savingDrip}>
              {savingDrip ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Check className="w-3 h-3 mr-1" />}
              {t('common.save')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowDrip(false)}>{t('common.cancel')}</Button>
            {hasDrip && (
              <Button size="sm" variant="ghost" className="text-destructive ml-auto"
                onClick={() => { setDripDays(''); setDripFrom(''); setDripReminder(false); }}
              >
                {t('module.dripClear')}
              </Button>
            )}
          </div>
        </div>
      )}
      {showGoal && (
        <div className="border-t border-border px-4 py-3 bg-muted/30 space-y-2">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('module.goals')}</p>
          <div className="flex items-center gap-3">
            <Switch
              id={`goals-${mod.id}`}
              checked={goalsEnabled}
              disabled={savingGoal}
              onCheckedChange={async (v) => {
                setGoalsEnabled(v);
                setSavingGoal(true);
                await supabase.from('modules').update({ goals_enabled: v }).eq('id', mod.id);
                setSavingGoal(false);
                queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
              }}
            />
            <Label htmlFor={`goals-${mod.id}`} className="text-sm cursor-pointer">
              {t('module.goalsEnable')}
            </Label>
            {savingGoal && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
          </div>
          <p className="text-xs text-muted-foreground">
            {t('module.goalsHint')}
          </p>
        </div>
      )}
      {expandedModule === mod.id && (
        <ModuleLessons moduleId={mod.id} onDelete={onDeleteLesson} onEdit={onEditLesson} />
      )}
    </div>
  );
}

export function ModuleLessons({ moduleId, onDelete, onEdit }: { moduleId: string; onDelete: (id: string) => void; onEdit: (lesson: LessonForEdit) => void }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { data: lessons = [], isLoading } = useQuery({
    queryKey: ['admin-lessons', moduleId],
    queryFn: async () => {
      const { data } = await supabase
        .from('lessons')
        .select('id, title, position, content_type, slug, video_url, content, content_html, is_free_preview, coaching_booking_url, webinar_starts_at, webinar_live_url, webinar_recorded_url, reflection_enabled, reflection_question, attachments, discord_thread_enabled, discord_thread_id')
        .eq('module_id', moduleId)
        .order('position');
      return data ?? [];
    },
  });

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const reorderLessons = async (orderedIds: string[]) => {
    await Promise.all(orderedIds.map((id, index) =>
      supabase.from('lessons').update({ position: index }).eq('id', id)
    ));
    queryClient.invalidateQueries({ queryKey: ['admin-lessons', moduleId] });
    queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
  };

  // Counted by key: the lessons are unmounted when the module is collapsed, but the copy goes on.
  const duplicating = useIsMutating({ mutationKey: ['duplicate-lesson', moduleId] }) > 0;
  const duplicate = useMutation({
    mutationKey: ['duplicate-lesson', moduleId],
    mutationFn: (lesson: typeof lessons[0]) => duplicateLesson(lesson.id, t('common.copySuffix')),
    onError: (e: Error, lesson) => toast.error(
      t(e instanceof CopyError && e.leftover ? 'lesson.duplicateLeftover' : 'lesson.duplicateError', { title: lesson.title, message: e.message }),
    ),
    // Also after an error: a copy that could not be removed must be visible.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-lessons', moduleId] });
      queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
    },
  });

  if (isLoading) return (
    <div className="px-4 py-3 border-t border-border bg-muted/20">
      <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
    </div>
  );

  if (lessons.length === 0) return (
    <div className="px-4 py-3 border-t border-border bg-muted/20">
      <p className="text-xs text-muted-foreground">{t('module.noLessons')}</p>
    </div>
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={(event: DragEndEvent) => {
        if (duplicating) return; // both write the positions
        const { active, over } = event;
        if (over && active.id !== over.id) {
          const oldIndex = lessons.findIndex(l => l.id === active.id);
          const newIndex = lessons.findIndex(l => l.id === over.id);
          reorderLessons(arrayMove(lessons, oldIndex, newIndex).map(l => l.id));
        }
      }}
    >
      <SortableContext items={lessons.map(l => l.id)} strategy={verticalListSortingStrategy} disabled={duplicating}>
        <div className="border-t border-border bg-muted/20 divide-y divide-border">
          {lessons.map(lesson => (
            <SortableLesson
              key={lesson.id}
              lesson={lesson}
              onDuplicate={() => duplicate.mutate(lesson)}
              duplicateDisabled={duplicating}
              onDelete={() => onDelete(lesson.id)}
              onEdit={() => onEdit({ ...lesson, module_id: moduleId, attachments: (lesson.attachments as LessonForEdit['attachments']) ?? null })}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

export function SortableLesson({
  lesson, onDuplicate, duplicateDisabled, onDelete, onEdit,
}: {
  lesson: { id: string; title: string; content_type: string | null; is_free_preview?: boolean | null; discord_thread_enabled?: boolean | null; discord_thread_id?: string | null };
  onDuplicate: () => void;
  /** While a lesson is being duplicated: a second copy would be placed from outdated positions. */
  duplicateDisabled?: boolean;
  onDelete: () => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation('admin');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: lesson.id });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 };

  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-3 px-6 py-2.5">
      <button aria-label={`${t('common.move')}: ${lesson.title}`} {...attributes} {...listeners} className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground touch-none">
        <GripVertical className="w-3.5 h-3.5" />
      </button>
      <div className="flex-1 min-w-0">
        <p className="text-sm text-foreground truncate">{lesson.title}</p>
        <div className="flex items-center gap-2">
          <p className="text-xs text-muted-foreground capitalize">{t(`lesson.typeNames.${lesson.content_type ?? 'text'}`, { defaultValue: lesson.content_type })}</p>
          {lesson.is_free_preview && (
            <span
              title={t('lesson.visibleBeforeEnroll')}
              className="text-[10px] px-1.5 py-0.5 rounded-full font-medium flex items-center gap-1 bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400"
            >
              <Eye className="w-2.5 h-2.5" />
              {t('lesson.previewBadge')}
            </span>
          )}
          {lesson.discord_thread_enabled && (
            <span
              title={lesson.discord_thread_id ? t('lesson.discordActive') : t('lesson.discordPending')}
              className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium flex items-center gap-1 ${
                lesson.discord_thread_id
                  ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400'
                  : 'bg-muted text-muted-foreground'
              }`}
            >
              <MessageSquare className="w-2.5 h-2.5" />
              Discord
            </span>
          )}
        </div>
      </div>
      <Button asChild variant="ghost" size="sm" className="h-7 w-7 p-0" title={t('lesson.view')}>
        <Link to={`/app/lektion/${lesson.id}`} aria-label={`${t('lesson.view')}: ${lesson.title}`}><ExternalLink className="w-3.5 h-3.5" /></Link>
      </Button>
      <Button aria-label={`${t('lesson.edit')}: ${lesson.title}`} variant="ghost" size="sm" className="h-7 w-7 p-0" title={t('lesson.edit')} onClick={onEdit}>
        <Edit className="w-3.5 h-3.5" />
      </Button>
      <Button aria-label={`${t('lesson.duplicate')}: ${lesson.title}`} variant="ghost" size="sm" className="h-7 w-7 p-0" title={t('lesson.duplicate')} disabled={duplicateDisabled} onClick={onDuplicate}>
        <Copy className="w-3.5 h-3.5" />
      </Button>
      <Button aria-label={`${t('lesson.delete')}: ${lesson.title}`} title={t('lesson.delete')} variant="ghost" size="sm" className="text-destructive hover:text-destructive h-7 w-7 p-0" onClick={onDelete}>
        <Trash2 className="w-3.5 h-3.5" />
      </Button>
    </div>
  );
}
