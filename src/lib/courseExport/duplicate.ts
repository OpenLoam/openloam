import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { slugify } from '@/lib/blocks/paths';
import { isMissingTable } from '@/lib/coursePayers';
import { fetchCourseRows } from './exporter';
import { fetchTakenSlugs, insertCourseDoc, uniqueSlug, type CourseInsertExtras } from './importer';
import { lessonToDoc, lessonToRow, moduleToDoc, moduleToRows, rowsToExport } from './mapping';
import type { LessonRow, ModuleRow } from './rows';

const db = supabase as unknown as SupabaseClient;

/**
 * Source course and catalogue visibility for the copy, but only when the columns exist: Vercel
 * deploys before the manual migration, and then the course is duplicated as before.
 */
function copyExtras(course: Record<string, unknown>, sourceId: string, listed: boolean | undefined): CourseInsertExtras {
  if (!('source_course_id' in course)) return {};
  return listed === undefined ? { source_course_id: sourceId } : { source_course_id: sourceId, listed };
}

/**
 * Duplicates a course via the same code as export/import, so that no fields are lost.
 * Media files are shared with the original (the URLs are copied, not the files). Always
 * unpublished; Discord link and webinar date are not carried over. The copy
 * points to the original (`source_course_id`) and inherits the catalogue visibility.
 * Also works for instructors on their own courses: RLS lets reading and
 * writing through, and the trigger `courses_add_creator_as_instructor` links them.
 */
export async function duplicateCourse(courseId: string, copySuffix: string) {
  const { course, modules, lessons } = await fetchCourseRows(courseId);
  const doc = rowsToExport(course, modules, lessons);
  doc.title = `${doc.title} ${copySuffix}`;
  doc.slug = `${doc.slug}-kopia`;
  return insertCourseDoc(doc, undefined, copyExtras(course, courseId, course.listed));
}

export type InstructorForCopy = { id: string; name: string | null; email: string | null };

/** The slug part for the instructor: the name, otherwise the local part of the email, otherwise "utbildare". */
export function instructorSlugPart(instructor: InstructorForCopy): string {
  const fromName = slugify(instructor.name ?? '');
  if (fromName) return fromName.slice(0, 40).replace(/-+$/g, '');
  const local = (instructor.email ?? '').split('@')[0];
  return slugify(local).slice(0, 40).replace(/-+$/g, '') || 'utbildare';
}

/**
 * Admin: copies a course to an instructor. The same title, slug with
 * the instructor's name, unlisted in the catalogue and with only that instructor linked.
 * Admin has a write policy on `course_instructors`. If the linking fails the
 * copy is deleted, so that no course without an owner is left behind.
 */
export async function copyCourseToInstructor(courseId: string, instructor: InstructorForCopy) {
  const { course, modules, lessons } = await fetchCourseRows(courseId);
  const doc = rowsToExport(course, modules, lessons);
  doc.slug = `${doc.slug}-${instructorSlugPart(instructor)}`;
  const result = await insertCourseDoc(doc, undefined, copyExtras(course, courseId, false));

  try {
    // An admin who also has the instructor role is linked by the creator trigger; the copy should have only the chosen instructor.
    const { error: delErr } = await db
      .from('course_instructors')
      .delete()
      .eq('course_id', result.courseId)
      .neq('user_id', instructor.id);
    if (delErr) throw delErr;
    const { error: insErr } = await db
      .from('course_instructors')
      .upsert({ course_id: result.courseId, user_id: instructor.id }, { onConflict: 'course_id,user_id', ignoreDuplicates: true });
    if (insErr) throw insErr;
    // The copy is paid for by the instructor. Tolerates the payer table not existing yet
    // (the migration can run after the deploy).
    const { error: billErr } = await db
      .from('course_billed_instructors')
      .insert({ course_id: result.courseId, user_id: instructor.id });
    if (billErr && !isMissingTable(billErr)) throw billErr;
  } catch (e) {
    const { error } = await db.from('courses').delete().eq('id', result.courseId);
    if (error) console.error(`Could not remove the copy ${result.courseId} after a failed link:`, error);
    throw e;
  }
  return result;
}

/** Duplicating a module or lesson failed. `leftover` = the half-finished copy could not be removed either. */
export class CopyError extends Error {
  constructor(message: string, public leftover: boolean) {
    super(message);
    this.name = 'CopyError';
  }
}

type Position = { id: string; position: number };

/**
 * Where the copy goes (directly after the original) and which later rows (modules or lessons) must
 * move up. `rows` is in display order. Gaps are kept, and later rows only ever move up, so a position
 * shared by two rows after the original is separated along the way. `shifts` is in the order to write
 * them, last row first: then no step puts two rows on the same position.
 */
export function planCopy(rows: Position[], sourceId: string) {
  const at = rows.findIndex((m) => m.id === sourceId);
  if (at < 0) throw new Error(`${sourceId} not found`);
  const position = rows[at].position + 1;
  const shifts: { id: string; from: number; to: number }[] = [];
  let last = position;
  for (const m of rows.slice(at + 1)) {
    const to = Math.max(m.position, last + 1);
    if (to !== m.position) shifts.push({ id: m.id, from: m.position, to });
    last = to;
  }
  return {
    position,
    shifts: shifts.reverse(),
    /** Free both before and after the shifts: the copy waits here until its place is empty. */
    parking: shifts.length > 0 ? last + 1 : position,
  };
}

type Positioned = 'modules' | 'lessons';

async function setPosition(table: Positioned, id: string, position: number) {
  const { error } = await db.from(table).update({ position }).eq('id', id);
  if (error) throw error;
}

/**
 * Writes a copy of a module or lesson and puts it directly after the original. There is no
 * transaction, so the copy is written last and moved into place when it is complete. On error it is
 * removed and the moved rows go back (`CopyError`).
 */
async function placeCopy(
  table: Positioned,
  plan: ReturnType<typeof planCopy>,
  row: Record<string, unknown>,
  writeContents: (copyId: string) => Promise<void> = async () => {},
): Promise<string> {
  // The id is chosen here, so that the copy can be removed even if the answer to the insert is lost.
  const copyId = crypto.randomUUID();
  let inserted = false;
  const moved: typeof plan.shifts = [];
  try {
    const { error } = await db.from(table).insert({ ...row, id: copyId });
    if (error) throw error;
    inserted = true;
    await writeContents(copyId);
    for (const shift of plan.shifts) {
      moved.push(shift);
      await setPosition(table, shift.id, shift.to);
    }
    if (plan.parking !== plan.position) await setPosition(table, copyId, plan.position);
    return copyId;
  } catch (e) {
    // A module's lessons follow (cascade). RLS can filter the row without an error (e.g. a role revoked
    // midway), so a copy that is known to exist must also be among the deleted rows.
    const { data: deleted, error: dErr } = await db.from(table).delete().eq('id', copyId).select('id');
    const leftover = !!dErr || (inserted && !deleted?.length);
    if (leftover) {
      console.error(`The copy ${copyId} in ${table} could not be removed:`, dErr ?? 'no row was deleted');
    } else {
      // Only when the copy is gone; otherwise it might stand where a row is going back to.
      try {
        for (const shift of moved.reverse()) await setPosition(table, shift.id, shift.from);
      } catch (undoError) {
        // Harmless: the order is right, there is only a gap in the numbering.
        console.error(`The positions in ${table} could not be restored:`, undoError);
      }
    }
    throw new CopyError((e as { message?: string })?.message ?? String(e), leftover);
  }
}

/**
 * Duplicates a module within its course via the same columns and mapping as the course export
 * (`rows.ts`), so that no field is lost: Discord ids and a webinar's start time and live link are
 * not carried over, the reminder email starts switched off, media files are shared with the original (the URLs are copied, not the files).
 * Also works for instructors in their own courses (RLS; a trigger clears `discord_thread_enabled`).
 */
export async function duplicateModule(moduleId: string, copySuffix: string): Promise<{ moduleId: string }> {
  const { data: source, error } = await db.from('modules').select('*').eq('id', moduleId).single();
  if (error) throw error;
  const [siblings, lessons, lessonSlugs] = await Promise.all([
    db.from('modules').select('id, position').eq('course_id', source.course_id).order('position'),
    db.from('lessons').select('*').eq('module_id', moduleId).order('position'),
    fetchTakenSlugs('lessons'),
  ]);
  if (siblings.error) throw siblings.error;
  if (lessons.error) throw lessons.error;

  const plan = planCopy(siblings.data as Position[], moduleId);
  const doc = moduleToDoc(source as ModuleRow, lessons.data as LessonRow[]);
  doc.title = `${doc.title} ${copySuffix}`;
  doc.drip.sendReminderEmail = false; // or participants could be reminded about a copy by mistake
  for (const l of doc.lessons) l.slug = uniqueSlug(l.slug, lessonSlugs);
  const rows = moduleToRows(doc, plan.parking);

  const copyId = await placeCopy('modules', plan, { ...rows.module, course_id: source.course_id }, async (id) => {
    if (rows.lessons.length === 0) return;
    const { error: lErr } = await db.from('lessons').insert(rows.lessons.map((l) => ({ ...l, module_id: id })));
    if (lErr) throw lErr;
  });
  return { moduleId: copyId };
}

/**
 * Duplicates a lesson within its module. Keeps what a copied module's lessons keep (`duplicateModule`).
 */
export async function duplicateLesson(lessonId: string, copySuffix: string): Promise<{ lessonId: string }> {
  const { data: source, error } = await db.from('lessons').select('*').eq('id', lessonId).single();
  if (error) throw error;
  const [siblings, slugs] = await Promise.all([
    db.from('lessons').select('id, position').eq('module_id', source.module_id).order('position'),
    fetchTakenSlugs('lessons'),
  ]);
  if (siblings.error) throw siblings.error;

  const plan = planCopy(siblings.data as Position[], lessonId);
  const doc = lessonToDoc(source as LessonRow);
  doc.title = `${doc.title} ${copySuffix}`;
  doc.slug = uniqueSlug(doc.slug, slugs);
  const row = { ...lessonToRow(doc, plan.parking), module_id: source.module_id };
  return { lessonId: await placeCopy('lessons', plan, row) };
}
