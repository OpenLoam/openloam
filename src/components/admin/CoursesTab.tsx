import { useMemo, useState } from 'react';
import type { Course } from '@/components/admin/types';
import { ExportCourseButton, ImportCourseButton } from '@/components/admin/CourseExportImport';
import { duplicateCourse as duplicateCourseShared, duplicateModule as duplicateModuleShared, CopyError } from '@/lib/courseExport/duplicate';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Plus, Edit, Trash2, Eye, EyeOff, ChevronDown, ChevronRight, Loader2, Copy, Send, Link2 } from 'lucide-react';
import { CourseLinkButtons } from '@/components/admin/courses/CourseLinkButtons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { confirmLeave } from '@/lib/leaveGuard';
import type { Tables } from '@/integrations/supabase/types';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CourseDialog } from './courses/CourseDialog';
import { ModuleDialog } from './courses/ModuleDialog';
import { LessonDialog } from './courses/LessonDialog';
import { LinkLanguageContext } from './links/linkLanguage';
import { SortableModule } from './courses/ModuleTree';
import { CourseDiscordSection } from './courses/CourseDiscordSection';
import { CohortsSection } from './courses/CohortsSection';
import type { LessonForEdit } from './courses/types';
import { useAuth } from '@/hooks/useAuth';
import { useTeamMode } from '@/hooks/useTeamMode';
import { useInstructorBilling } from '@/hooks/useInstructorBilling';
import { useInstructors } from '@/hooks/useInstructors';
import { AddParticipantsButton } from '@/components/admin/participants/AddParticipantsButton';
import { useCoursePayers } from '@/hooks/useCoursePayers';
import { payersByCourse } from '@/lib/coursePayers';
import { CourseInstructorsSection } from './courses/CourseInstructorsSection';
import { CopyToInstructorDialog } from './courses/CopyToInstructorDialog';
import { filterCoursesByInstructor, instructorNamesForCourse, type InstructorFilter } from './courses/instructorFilter';
import { courseLanguages, filterCourses, hasActiveCourseFilters, NO_COURSE_FILTERS, type CourseFilters } from './courses/courseFilters';
import { useSelfPacedCourseIds } from './courses/useSelfPacedCourseIds';
import { useLanguage } from '@/hooks/useLanguage';
import { untilDone } from '@/lib/unsavedChanges';
import { deletePurchasableItem } from '@/lib/purchasedItemDeletion';
import { CertificateSettings } from '@/components/admin/CertificateSettings';
import { DeletionBlockedDialog, type BlockedDeletion } from '@/components/admin/DeletionBlockedDialog';

const EMPTY_PAYERS: ReadonlySet<string> = new Set();

export function CoursesTab({ courses, isLoading }: { courses: Course[]; isLoading: boolean }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  // Instructors: deleting a course is admin-only; Discord create/sync also for the course's instructors, clear only admin. Hiding only, RLS is the boundary.
  const { isAdmin } = useAuth();
  // Team mode: admin sees and manages the course's instructors.
  const { enabled: teamMode } = useTeamMode();
  const { billing } = useInstructorBilling();
  const showInstructors = isAdmin && teamMode;
  const { data: instructorData } = useInstructors(showInstructors);
  const payers = useCoursePayers(showInstructors && billing.enabled);
  const payerMap = useMemo(() => payersByCourse(payers.rows), [payers.rows]);
  const instructorNames = (courseId: string) =>
    instructorData ? instructorNamesForCourse(courseId, instructorData.links, instructorData.instructors) : [];
  // Filter per instructor and "Copy to instructor", admin only in team mode.
  const [instructorFilter, setInstructorFilter] = useState<InstructorFilter>('all');
  const [copyTarget, setCopyTarget] = useState<Course | null>(null);
  // Status, language and pacing filters, for admins and instructors alike.
  const [filters, setFilters] = useState<CourseFilters>(NO_COURSE_FILTERS);
  const selfPacedCourseIds = useSelfPacedCourseIds();
  const { language: uiLanguage } = useLanguage();
  const languages = courseLanguages(courses);
  const languageName = (code: string) => {
    try {
      return new Intl.DisplayNames([uiLanguage], { type: 'language' }).of(code) ?? code;
    } catch {
      return code;
    }
  };
  const byInstructor = showInstructors && instructorData
    ? filterCoursesByInstructor(courses, instructorData.links, instructorFilter)
    : courses;
  const visibleCourses = filterCourses(byInstructor, filters, selfPacedCourseIds);
  const anyFilterActive = hasActiveCourseFilters(filters) || (showInstructors && instructorFilter !== 'all');
  const selectClass = 'border border-input rounded-lg px-2.5 py-1.5 text-sm bg-card text-foreground';
  const titleById = new Map(courses.map(c => [c.id, c.title]));
  const [expandedCourse, setExpandedCourse] = useState<string | null>(null);
  const [expandedModule, setExpandedModule] = useState<string | null>(null);
  const [showCourseDialog, setShowCourseDialog] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [showModuleDialog, setShowModuleDialog] = useState(false);
  const [moduleForCourse, setModuleForCourse] = useState<string | null>(null);
  const [showLessonDialog, setShowLessonDialog] = useState(false);
  const [lessonForModule, setLessonForModule] = useState<{ moduleId: string; nextPosition: number } | null>(null);
  const [editingLesson, setEditingLesson] = useState<LessonForEdit | null>(null);

  // A course that has purchases can't be deleted: the database refuses and the dialog says why.
  const [blocked, setBlocked] = useState<(BlockedDeletion & { course: Course }) | null>(null);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const deleteCourse = useMutation({
    mutationFn: ({ course }: { course: Course; button: HTMLElement }) => deletePurchasableItem('courses', course.id),
    onSuccess: (result, { course, button }) => {
      if (result.status === 'blocked') {
        setBlocked({ kind: 'course', title: course.title, isPublished: !!course.is_published, reason: result.reason, returnTo: button, course });
        setBlockedOpen(true);
      } else if (result.status === 'not_deleted') toast.error(t('deletionBlocked.course.notDeleted'));
      else if (result.status === 'error') toast.error(t('deletionBlocked.course.failed', { msg: result.message || t('common.unknownError') }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['admin-courses'] }),
  });

  const [duplicatingCourseId, setDuplicatingCourseId] = useState<string | null>(null);

  const duplicateCourse = async (course: Course) => {
    setDuplicatingCourseId(course.id);
    try {
      await untilDone(duplicateCourseShared(course.id, t('common.copySuffix')));
      queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
    } finally {
      setDuplicatingCourseId(null);
    }
  };

  const deleteModule = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('modules').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-courses'] }),
  });

  const deleteLesson = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('lessons').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
      queryClient.invalidateQueries({ queryKey: ['admin-lessons'] });
    },
  });

  const duplicateModule = useMutation({
    mutationFn: (mod: Tables<'modules'>) => duplicateModuleShared(mod.id, t('common.copySuffix')),
    onError: (e: Error, mod) => toast.error(
      t(e instanceof CopyError && e.leftover ? 'module.duplicateLeftover' : 'module.duplicateError', { title: mod.title, message: e.message }),
    ),
    // Also after an error: a copy that could not be removed must be visible.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['admin-courses'] }),
  });

  const reorderModules = async (courseId: string, orderedIds: string[]) => {
    await Promise.all(orderedIds.map((id, index) =>
      supabase.from('modules').update({ position: index }).eq('id', id)
    ));
    queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
  };

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  return (
    <>
          <div>
            <div className="flex flex-wrap justify-end gap-2 mb-4">
              <div className="mr-auto flex flex-wrap gap-2">
                <select
                  className={selectClass}
                  value={filters.status}
                  onChange={e => setFilters(f => ({ ...f, status: e.target.value as CourseFilters['status'] }))}
                  aria-label={t('courses.filters.status')}
                >
                  <option value="all">{t('courses.filters.statusAll')}</option>
                  <option value="published">{t('common.published')}</option>
                  <option value="draft">{t('common.draft')}</option>
                </select>
                <select
                  className={selectClass}
                  value={filters.pacing}
                  onChange={e => setFilters(f => ({ ...f, pacing: e.target.value as CourseFilters['pacing'] }))}
                  aria-label={t('courses.filters.pacing')}
                >
                  <option value="all">{t('courses.filters.pacingAll')}</option>
                  <option value="selfPaced">{t('courses.filters.selfPaced')}</option>
                  <option value="scheduled">{t('courses.filters.scheduled')}</option>
                </select>
                {languages.length > 1 && (
                  <select
                    className={selectClass}
                    value={filters.language}
                    onChange={e => setFilters(f => ({ ...f, language: e.target.value }))}
                    aria-label={t('courses.filters.language')}
                  >
                    <option value="all">{t('courses.filters.languageAll')}</option>
                    {languages.map(code => (
                      <option key={code} value={code}>{languageName(code)}</option>
                    ))}
                  </select>
                )}
              {showInstructors && instructorData && instructorData.instructors.length > 0 && (
                <select
                  className={selectClass}
                  value={instructorFilter}
                  onChange={e => setInstructorFilter(e.target.value as InstructorFilter)}
                  aria-label={t('courses.instructorFilter.label')}
                >
                  <option value="all">{t('courses.instructorFilter.all')}</option>
                  <option value="none">{t('courses.instructorFilter.none')}</option>
                  {instructorData.instructors.map(p => (
                    <option key={p.id} value={p.id}>{p.name || p.email || p.id}</option>
                  ))}
                </select>
              )}
              </div>
              <ImportCourseButton />
              <Button onClick={() => { setEditingCourse(null); setShowCourseDialog(true); }} size="sm">
                <Plus className="w-4 h-4 mr-2" />
                {t('courses.newCourse')}
              </Button>
            </div>

            {isLoading ? (
              <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
            ) : (
              <div className="space-y-3">
                {anyFilterActive && visibleCourses.length === 0 && (
                  <p className="text-sm text-muted-foreground">{t('courses.instructorFilter.empty')}</p>
                )}
                {visibleCourses.map(course => (
                  <div key={course.id} className="bg-card border border-border rounded-xl card-shadow overflow-hidden">
                    <div className="flex flex-wrap items-center gap-3 px-4 sm:px-5 py-4">
                      <button
                        aria-label={t('courses.modulesOf', { title: course.title })} aria-expanded={expandedCourse === course.id}
                        onClick={() => confirmLeave(() => setExpandedCourse(expandedCourse === course.id ? null : course.id), 'module-row')}
                        className="text-muted-foreground hover:text-foreground transition-colors"
                      >
                        {expandedCourse === course.id ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </button>

                      <div className="flex-1 min-w-0">
                        <h3 className="font-semibold text-foreground truncate">{course.title}</h3>
                        <div className="flex items-center gap-2 mt-0.5 min-w-0">
                          <span className="text-xs text-muted-foreground truncate">{course.slug}</span>
                          <span className="text-xs text-muted-foreground">•</span>
                          <span className="text-xs text-muted-foreground shrink-0">{t('courses.participantCount', { count: course.enrollment_count })}</span>
                        </div>
                        {showInstructors && instructorNames(course.id).length > 0 && (
                          <p className="text-xs text-muted-foreground mt-0.5 truncate">
                            {t('instructor.column', { names: instructorNames(course.id).join(', ') })}
                          </p>
                        )}
                        {course.source_course_id && titleById.has(course.source_course_id) && (
                          <p className="text-xs text-muted-foreground mt-0.5 truncate">
                            {t('courses.copyOf', { title: titleById.get(course.source_course_id) })}
                          </p>
                        )}
                      </div>

                      {/* Mobile: actions on their own row under the title */}
                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                          {course.is_free ? (
                            <Badge className="bg-accent/10 text-accent border-0 text-xs">{t('common.free')}</Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs">
                              {(course.price_cents / 100)} {course.currency}
                            </Badge>
                          )}
                          {course.is_published ? (
                            <Badge className="bg-success/10 text-success border-0 text-xs gap-1">
                              <Eye className="w-3 h-3" />{t('common.published')}
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs gap-1">
                              <EyeOff className="w-3 h-3" />{t('common.draft')}
                            </Badge>
                          )}
                          {course.listed === false && (
                            <Badge variant="outline" className="text-xs gap-1" title={t('courses.unlistedHint')}>
                              <Link2 className="w-3 h-3" />{t('courses.unlisted')}
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                          <CourseLinkButtons slug={course.slug} language={course.language} />
                          <Button aria-label={`${t('courses.edit')}: ${course.title}`} variant="ghost" size="sm" onClick={() => { setEditingCourse(course); setShowCourseDialog(true); }} title={t('courses.edit')}>
                            <Edit className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            aria-label={`${t('courses.duplicate')}: ${course.title}`}
                            variant="ghost"
                            size="sm"
                            title={t('courses.duplicate')}
                            disabled={duplicatingCourseId === course.id}
                            onClick={() => {
                              if (confirm(t('courses.confirmDuplicate', { title: course.title }))) duplicateCourse(course);
                            }}
                          >
                            {duplicatingCourseId === course.id
                              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              : <Copy className="w-3.5 h-3.5" />
                            }
                          </Button>
                          {showInstructors && (
                            <Button
                              variant="ghost"
                              size="sm"
                              title={t('courses.copyToInstructor.title')}
                              aria-label={t('courses.copyToInstructor.title')}
                              onClick={() => setCopyTarget(course)}
                            >
                              <Send className="w-3.5 h-3.5" />
                            </Button>
                          )}
                          <AddParticipantsButton courseId={course.id} courseTitle={course.title} />
                          <ExportCourseButton courseId={course.id} title={course.title} />
                          {isAdmin && (
                            <Button
                              aria-label={`${t('courses.delete')}: ${course.title}`}
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:text-destructive"
                              title={t('courses.delete')}
                              disabled={deleteCourse.isPending}
                              onClick={(e) => {
                                const button = e.currentTarget;
                                if (confirm(t('courses.confirmDelete', { title: course.title }))) deleteCourse.mutate({ course, button });
                              }}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>

                    {expandedCourse === course.id && (
                      <div className="border-t border-border bg-muted/30 px-5 py-4">
                        <CohortsSection courseId={course.id} />
                        <CourseDiscordSection course={course} canClear={isAdmin} />
                        {showInstructors && instructorData && (
                          <CourseInstructorsSection
                            courseId={course.id}
                            instructors={instructorData.instructors}
                            links={instructorData.links}
                            payerIds={billing.enabled && payers.available ? payerMap.get(course.id) ?? EMPTY_PAYERS : undefined}
                          />
                        )}
                        <div className="flex items-center justify-between mb-3 mt-6">
                          <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">{t('courses.modules')}</h4>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => { setModuleForCourse(course.id); setShowModuleDialog(true); }}
                          >
                            <Plus className="w-3.5 h-3.5 mr-1.5" />
                            {t('courses.newModule')}
                          </Button>
                        </div>
                        {course.modules.length === 0 ? (
                          <p className="text-sm text-muted-foreground">{t('courses.noModules')}</p>
                        ) : (
                          <DndContext
                            sensors={sensors}
                            collisionDetection={closestCenter}
                            onDragEnd={(event: DragEndEvent) => {
                              if (duplicateModule.isPending) return; // both write the positions
                              const { active, over } = event;
                              if (over && active.id !== over.id) {
                                const oldIndex = course.modules.findIndex(m => m.id === active.id);
                                const newIndex = course.modules.findIndex(m => m.id === over.id);
                                const reordered = arrayMove(course.modules, oldIndex, newIndex);
                                reorderModules(course.id, reordered.map(m => m.id));
                              }
                            }}
                          >
                            <SortableContext items={course.modules.map(m => m.id)} strategy={verticalListSortingStrategy} disabled={duplicateModule.isPending}>
                              <div className="space-y-2">
                                {course.modules.map((mod) => (
                                  <SortableModule
                                    key={mod.id}
                                    mod={mod}
                                    expandedModule={expandedModule}
                                    setExpandedModule={setExpandedModule}
                                    onNewLesson={() => { setLessonForModule({ moduleId: mod.id, nextPosition: mod.lesson_count }); setEditingLesson(null); setShowLessonDialog(true); }}
                                    onDuplicate={() => duplicateModule.mutate(mod)}
                                    duplicateDisabled={duplicateModule.isPending}
                                    onDelete={() => { if (confirm(t('courses.confirmDeleteModule', { title: mod.title }))) deleteModule.mutate(mod.id); }}
                                    onDeleteLesson={(id) => { if (confirm(t('courses.confirmDeleteLesson'))) deleteLesson.mutate(id); }}
                                    onEditLesson={(lesson) => { setEditingLesson(lesson); setLessonForModule(null); setShowLessonDialog(true); }}
                                  />
                                ))}
                              </div>
                            </SortableContext>
                          </DndContext>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
      {isAdmin && <CertificateSettings />}
      {showInstructors && instructorData && (
        <CopyToInstructorDialog
          course={copyTarget}
          instructors={instructorData.instructors}
          onClose={() => setCopyTarget(null)}
        />
      )}
      <CourseDialog
        open={showCourseDialog}
        onClose={() => setShowCourseDialog(false)}
        course={editingCourse}
      />
      <DeletionBlockedDialog
        blocked={blocked}
        open={blockedOpen}
        onClose={() => setBlockedOpen(false)}
        onEdit={() => {
          if (!blocked) return;
          setEditingCourse(blocked.course);
          setShowCourseDialog(true);
        }}
      />
      <ModuleDialog
        open={showModuleDialog}
        onClose={() => setShowModuleDialog(false)}
        courseId={moduleForCourse}
        nextPosition={courses.find(c => c.id === moduleForCourse)?.modules.length ?? 0}
      />
      <LinkLanguageContext.Provider value={courses.find((c) => c.id === expandedCourse)?.language ?? null}>
      <LessonDialog
        open={showLessonDialog}
        onClose={() => { setShowLessonDialog(false); setEditingLesson(null); }}
        moduleId={editingLesson?.module_id ?? lessonForModule?.moduleId ?? null}
        nextPosition={lessonForModule?.nextPosition ?? 0}
        editingLesson={editingLesson}
      />
      </LinkLanguageContext.Provider>
    </>
  );
}
