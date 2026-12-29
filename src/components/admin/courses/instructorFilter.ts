/** The filter in the course list: all, courses without an instructor (the site's own) or one instructor's courses. */
export type InstructorFilter = 'all' | 'none' | string;

export function filterCoursesByInstructor<T extends { id: string }>(
  courses: T[],
  links: { course_id: string; user_id: string }[],
  filter: InstructorFilter,
): T[] {
  if (filter === 'all') return courses;
  if (filter === 'none') {
    const withInstructor = new Set(links.map(l => l.course_id));
    return courses.filter(c => !withInstructor.has(c.id));
  }
  const mine = new Set(links.filter(l => l.user_id === filter).map(l => l.course_id));
  return courses.filter(c => mine.has(c.id));
}

/** The names of the course's instructors (name, otherwise email), in the same order as the list of instructors. */
export function instructorNamesForCourse(
  courseId: string,
  links: { course_id: string; user_id: string }[],
  instructors: { id: string; name: string | null; email: string | null }[],
): string[] {
  const ids = new Set(links.filter(l => l.course_id === courseId).map(l => l.user_id));
  return instructors.filter(p => ids.has(p.id)).map(p => p.name || p.email || '').filter(Boolean);
}

/** Label in the course picker: "Title (Instructor, 4)", without an instructor "Title (4)". Tells courses with the same title apart. */
export function courseOptionLabel(title: string, count: number, instructorNames: string[]): string {
  return instructorNames.length > 0 ? `${title} (${instructorNames.join(', ')}, ${count})` : `${title} (${count})`;
}
