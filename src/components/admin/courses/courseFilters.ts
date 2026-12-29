/** Filters for the course list in Admin → Courses: status, language and pacing. The instructor filter lives in instructorFilter.ts. */
export type StatusFilter = 'all' | 'published' | 'draft';
export type PacingFilter = 'all' | 'selfPaced' | 'scheduled';

export type CourseFilters = {
  status: StatusFilter;
  /** 'all' or a language code from `courses.language`. */
  language: string;
  pacing: PacingFilter;
};

export const NO_COURSE_FILTERS: CourseFilters = { status: 'all', language: 'all', pacing: 'all' };

export function hasActiveCourseFilters(f: CourseFilters): boolean {
  return f.status !== 'all' || f.language !== 'all' || f.pacing !== 'all';
}

/**
 * `selfPacedCourseIds`: courses with at least one self-paced cohort. A course counts as
 * self-paced when it has one, and as scheduled when it has none.
 */
export function filterCourses<T extends { id: string; is_published: boolean; language: string }>(
  courses: T[],
  filters: CourseFilters,
  selfPacedCourseIds: ReadonlySet<string>,
): T[] {
  return courses.filter(c =>
    (filters.status === 'all' || (filters.status === 'published') === c.is_published)
    && (filters.language === 'all' || c.language === filters.language)
    && (filters.pacing === 'all' || (filters.pacing === 'selfPaced') === selfPacedCourseIds.has(c.id)),
  );
}

/** The languages that occur among the courses, sorted, so the filter only offers real choices. */
export function courseLanguages(courses: { language: string }[]): string[] {
  return [...new Set(courses.map(c => c.language).filter(Boolean))].sort();
}
