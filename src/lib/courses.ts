import { supabase } from '@/integrations/supabase/client';
import { fetchCourseOutline } from '@/lib/courseOutline';
import type { Tables } from '@/integrations/supabase/types';
import type { CatalogCohort } from '@/lib/courseCatalog';
import { COURSE_COLUMNS } from '@/lib/publicColumns';
import { isMissingColumn } from '@/lib/campaignPagesAdmin';

/** The coaching calendar is not readable here, and the captions are read by themselves (src/lib/publicColumns.ts). */
type CourseRow = Omit<Tables<'courses'>, 'coaching_cal_url' | 'trailer_captions'>;

/**
 * The catalogue query with the `listed` filter. Vercel deploys before the manual
 * migration: if the column is missing the query is re-run without the filter (all courses listed, as before).
 */
async function selectListedCourses(build: (listedOnly: boolean) => PromiseLike<{ data: CourseRow[] | null; error: { code?: string } | null }>) {
  const first = await build(true);
  if (first.error && isMissingColumn(first.error)) return build(false);
  return first;
}

/**
 * Published courses in a language with the number of modules, lessons and reviews.
 * Shared by the Courses page and the course block (same query key `['courses', language]`).
 * Courses in other languages: `fetchCoursesInOtherLanguages` (key `['courses', language, 'other']`,
 * so that invalidating `['courses']` also refetches them).
 * The lesson count is fetched via `fetchCourseOutline` (RPC), never directly from `lessons`.
 */
export type Course = CourseRow & {
  module_count: number;
  lesson_count: number;
  review_count: number;
  avg_rating: number | null;
};

export async function fetchCourses(language: string): Promise<Course[]> {
  const { data: courses, error } = await selectListedCourses((listedOnly) => {
    let q = supabase.from('courses').select(COURSE_COLUMNS).eq('is_published', true);
    if (listedOnly) q = q.eq('listed', true); // unlisted courses are reached only via a link
    return q.eq('language', language).order('created_at', { ascending: false });
  });
  if (error) throw error;
  return enrichCourses(courses ?? []);
}

/** Published courses in all languages other than `language` (shown with a language label on the Courses page). */
export async function fetchCoursesInOtherLanguages(language: string): Promise<Course[]> {
  const { data: courses, error } = await selectListedCourses((listedOnly) => {
    let q = supabase.from('courses').select(COURSE_COLUMNS).eq('is_published', true);
    if (listedOnly) q = q.eq('listed', true);
    return q.neq('language', language).order('created_at', { ascending: false });
  });
  if (error) throw error;
  return enrichCourses(courses ?? []);
}

/**
 * The cohorts' state for the catalogue's groups. `cohorts` is publicly readable;
 * only the columns that `courseGroup` needs are fetched.
 */
export async function fetchCatalogCohorts(courseIds: string[]): Promise<CatalogCohort[]> {
  if (courseIds.length === 0) return [];
  const { data, error } = await supabase
    .from('cohorts')
    .select('course_id, start_date, end_date, self_paced, enrollment_open')
    .in('course_id', courseIds);
  if (error) throw error;
  return data ?? [];
}

async function enrichCourses(courses: CourseRow[]): Promise<Course[]> {
  const enriched = await Promise.all(
    courses.map(async (course) => {
      const { count: module_count } = await supabase
        .from('modules')
        .select('id', { count: 'exact', head: true })
        .eq('course_id', course.id);
      const lesson_count = (await fetchCourseOutline(course.id)).length;
      // Fetch approved reviews
      const { data: reviews } = await supabase
        .from('reviews')
        .select('rating')
        .eq('course_id', course.id)
        .eq('status', 'approved');
      const reviewsWithRating = (reviews ?? []).filter(r => r.rating != null);
      const avg_rating = reviewsWithRating.length > 0
        ? reviewsWithRating.reduce((s, r) => s + (r.rating ?? 0), 0) / reviewsWithRating.length
        : null;
      return { ...course, module_count: module_count ?? 0, lesson_count, review_count: (reviews ?? []).length, avg_rating };
    })
  );
  return enriched;
}

/** Some courses, whatever their language: only those that are published and listed. In the order of `ids`. */
export async function fetchListedCoursesById(ids: string[]): Promise<Course[]> {
  if (ids.length === 0) return [];
  const { data: courses, error } = await selectListedCourses((listedOnly) => {
    let q = supabase.from('courses').select(COURSE_COLUMNS).eq('is_published', true);
    if (listedOnly) q = q.eq('listed', true);
    return q.in('id', ids);
  });
  if (error) throw error;
  return enrichCourses((courses ?? []).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)));
}
