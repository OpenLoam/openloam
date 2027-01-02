import { captionsToJson, parseTrailerCaptions } from '@/lib/trailerCaptions';
import {
  CURRENT_VERSION,
  FORMAT_NAME,
  KNOWN_LESSON_TYPES,
  type CourseDoc,
  type LessonDocV1,
  type ModuleDocV1,
  type QuizQuestionV1,
} from './schema';
import { toIframeSrc } from '@/lib/videoEmbed';
import type { Attachment, CourseRow, LessonRow, ModuleRow } from './rows';

/* ─────────────────────────── rows → document ─────────────────────────── */

/** The same rules as slugify in Admin, so that older slugs always pass the schema. */
export function toSlug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/å/g, 'a').replace(/ä/g, 'a').replace(/ö/g, 'o')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'kurs'
  );
}

/** The editor allows pasted `<iframe …>` code. The format stores only the URL. */
function plainUrl(v: string | null | undefined): string | null {
  if (!v?.trim()) return null;
  return v.trim().startsWith('<') ? toIframeSrc(v) : v;
}

function parseQuiz(content: string | null): QuizQuestionV1[] | undefined {
  if (!content) return undefined;
  try {
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed?.questions)) return parsed.questions as QuizQuestionV1[];
  } catch {
    /* broken quiz JSON ⇒ exported without questions */
  }
  return undefined;
}

export function lessonToDoc(row: LessonRow, index = 0): LessonDocV1 {
  const type = row.content_type || 'text';
  const doc: LessonDocV1 = {
    ref: `l${index + 1}`,
    title: row.title,
    slug: toSlug(row.slug || row.title),
    type,
    videoUrl: plainUrl(row.video_url),
    html: row.content_html,
    isFreePreview: row.is_free_preview,
    reflection: { enabled: row.reflection_enabled, question: row.reflection_question },
    attachments: (row.attachments ?? []).map((a) => ({
      name: a.name,
      file: a.url,
      mime: a.mime ?? '',
      size: a.size ?? 0,
    })),
    discordThread: row.discord_thread_enabled,
    coachingBookingUrl: row.coaching_booking_url || null,
  };
  if (type === 'quiz') {
    const questions = parseQuiz(row.content);
    if (questions) doc.quiz = { questions };
  } else {
    doc.text = row.content;
  }
  if (type === 'webinar' || row.webinar_recorded_url) {
    doc.webinar = { recordedUrl: plainUrl(row.webinar_recorded_url) };
  }
  return doc;
}

/** One module with its lessons (`lessons` may hold other modules' rows too). */
export function moduleToDoc(m: ModuleRow, lessons: LessonRow[], index = 0): ModuleDocV1 {
  return {
    ref: `m${index + 1}`,
    title: m.title,
    drip: {
      afterDays: m.available_after_days,
      from: m.available_from,
      sendReminderEmail: m.send_reminder_email,
    },
    goalsEnabled: m.goals_enabled,
    lessons: lessons
      .filter((l) => l.module_id === m.id)
      .sort((a, b) => a.position - b.position)
      .map(lessonToDoc),
  };
}

/**
 * Rows → export document. The order of modules and lessons in the arrays is
 * their `position`, so sort here. Media URLs are left untouched (see assets.ts).
 */
export function rowsToExport(
  course: CourseRow,
  modules: ModuleRow[],
  lessons: LessonRow[],
): CourseDoc {
  const sortedModules = [...modules].sort((a, b) => a.position - b.position);
  return {
    ref: 'c1',
    title: course.title,
    slug: toSlug(course.slug),
    language: course.language,
    description: course.description,
    coverImage: course.cover_image_url,
    trailerUrl: plainUrl(course.trailer_url),
    trailerCaptions: parseTrailerCaptions(course.trailer_captions),
    courseGoalEnabled: course.course_goal_enabled,
    pricing: {
      isFree: course.is_free,
      priceCents: course.price_cents,
      companyPriceCents: course.price_company_cents ?? null,
      currency: course.currency,
      coachingPriceCents: course.coaching_price_cents,
      coachingCalUrl: course.coaching_cal_url ?? '',
    },
    modules: sortedModules.map((m, mi) => moduleToDoc(m, lessons, mi)),
  };
}

/* ─────────────────────────── document → rows ─────────────────────────── */

export type CourseInsert = Omit<CourseRow, 'id' | 'created_at' | 'created_by' | 'updated_at' | 'discord_category_id' | 'discord_structure_created_at' | 'listed' | 'source_course_id' | 'certificate_mode'>;
export type ModuleInsert = Omit<ModuleRow, 'id' | 'course_id' | 'created_at' | 'discord_forum_channel_id' | 'discord_role_id' | 'discord_role_name'>;
export type LessonInsert = Omit<LessonRow, 'id' | 'module_id' | 'created_at' | 'discord_thread_id'>;

export type ModuleRowsFromDoc = { module: ModuleInsert; lessons: LessonInsert[] };

export type RowsFromDoc = {
  course: CourseInsert;
  modules: ModuleRowsFromDoc[];
};

export function lessonToRow(l: LessonDocV1, position: number): LessonInsert {
  const content =
    l.type === 'quiz'
      ? l.quiz && l.quiz.questions.length > 0
        ? JSON.stringify({
            questions: l.quiz.questions.map((q) => ({
              id: q.id ?? crypto.randomUUID(),
              question: q.question,
              options: q.options,
              correctIndex: q.correctIndex,
              explanation: q.explanation ?? '',
              shuffle: q.shuffle,
              showCount: q.showCount,
            })),
          })
        : null
      : l.text ?? null;
  const attachments: Attachment[] = l.attachments.map((a) => ({
    name: a.name,
    url: a.file,
    size: a.size,
    mime: a.mime,
  }));
  return {
    title: l.title,
    slug: l.slug,
    position,
    content_type: l.type,
    content,
    content_html: l.html ?? null,
    video_url: l.videoUrl || null,
    is_free_preview: l.isFreePreview,
    coaching_booking_url: l.coachingBookingUrl || null,
    webinar_starts_at: null,
    webinar_live_url: null,
    webinar_recorded_url: l.webinar?.recordedUrl || null,
    reflection_enabled: l.reflection.enabled,
    reflection_question: l.reflection.question ?? null,
    attachments: attachments.length > 0 ? attachments : null,
    discord_thread_enabled: l.discordThread,
  };
}

/** One module of the document → rows to write. Used by the import and by module duplication. */
export function moduleToRows(m: ModuleDocV1, position: number): ModuleRowsFromDoc {
  return {
    module: {
      title: m.title,
      position,
      available_after_days: m.drip.afterDays ?? null,
      available_from: m.drip.from ?? null,
      send_reminder_email: m.drip.sendReminderEmail,
      goals_enabled: m.goalsEnabled,
    },
    lessons: m.lessons.map((l, li) => lessonToRow(l, li)),
  };
}

/** Export document → rows to write. Always an unpublished course. */
export function exportToRows(doc: CourseDoc): RowsFromDoc {
  return {
    course: {
      title: doc.title,
      slug: doc.slug,
      description: doc.description ?? null,
      cover_image_url: doc.coverImage ?? null,
      is_free: doc.pricing.isFree,
      price_cents: doc.pricing.priceCents,
      price_company_cents: doc.pricing.companyPriceCents,
      currency: doc.pricing.currency,
      is_published: false,
      language: doc.language,
      trailer_url: doc.trailerUrl ?? null,
      trailer_captions: captionsToJson(parseTrailerCaptions(doc.trailerCaptions)),
      course_goal_enabled: doc.courseGoalEnabled,
      coaching_price_cents: doc.pricing.coachingPriceCents,
      coaching_cal_url: doc.pricing.coachingCalUrl,
    },
    modules: doc.modules.map((m, mi) => moduleToRows(m, mi)),
  };
}

/* ───────────────────────────── unknown types ───────────────────────────── */

export type SkippedLesson = { moduleTitle: string; lessonTitle: string; type: string };

const KNOWN = new Set<string>(KNOWN_LESSON_TYPES);

/** Lessons with a type this version does not know about. Never become silent text lessons. */
export function findUnknownLessonTypes(doc: CourseDoc): SkippedLesson[] {
  return doc.modules.flatMap((m) =>
    m.lessons
      .filter((l) => !KNOWN.has(l.type))
      .map((l) => ({ moduleTitle: m.title, lessonTitle: l.title, type: l.type })),
  );
}

export function withoutUnknownLessonTypes(doc: CourseDoc): CourseDoc {
  return {
    ...doc,
    modules: doc.modules.map((m) => ({ ...m, lessons: m.lessons.filter((l) => KNOWN.has(l.type)) })),
  };
}

/* ───────────────────────────── manifest ───────────────────────────── */

export function buildManifest(
  assets: Record<string, { sha256: string; size: number; mime: string }>,
  source: { site?: string; appVersion?: string },
) {
  return {
    format: FORMAT_NAME,
    version: CURRENT_VERSION,
    exportedAt: new Date().toISOString(),
    source,
    assets,
  };
}
