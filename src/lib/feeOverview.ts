/**
 * Rows for the admin's fee overview (Fees → Courses / Instructors). Pure functions: the
 * component fetches courses, instructor links, payers and own prices and passes them in.
 *
 * A payer's fee per enrolment is their own price (profiles.instructor_fee_cents) or the standard
 * price; 0 means no fee. Several payers on a course each pay their full fee.
 */

export type OverviewCourse = { id: string; title: string; enrollment_count: number };
export type OverviewLink = { course_id: string; user_id: string };
export type OverviewInstructor = { id: string; name: string | null; email: string | null; instructor_fee_cents: number | null };

export type CourseFeeRow = {
  courseId: string;
  title: string;
  enrollmentCount: number;
  instructorIds: string[];
  payers: { id: string; feeCents: number }[];
  /** Has instructors but nobody pays: no fees are created for the course. */
  noPayer: boolean;
};

export type InstructorFeeRowView = {
  id: string;
  label: string;
  ownFeeCents: number | null;
  feeCents: number;
  /** Courses the instructor is linked to, the paid ones flagged. */
  courses: { courseId: string; title: string; pays: boolean }[];
};

export type CourseFilter = 'all' | 'withInstructors' | 'noPayer';

export function effectiveFee(ownFeeCents: number | null | undefined, standardCents: number): number {
  return ownFeeCents ?? standardCents;
}

export function instructorLabel(p: { id: string; name: string | null; email: string | null }): string {
  return p.name || p.email || p.id;
}

export function buildCourseFeeRows(
  courses: OverviewCourse[],
  links: OverviewLink[],
  payers: Map<string, ReadonlySet<string>>,
  instructors: OverviewInstructor[],
  standardCents: number,
): CourseFeeRow[] {
  const own = new Map(instructors.map((p) => [p.id, p.instructor_fee_cents]));
  return courses.map((c) => {
    const instructorIds = links.filter((l) => l.course_id === c.id).map((l) => l.user_id);
    const paying = payers.get(c.id) ?? new Set<string>();
    const payerList = instructorIds
      .filter((id) => paying.has(id))
      .map((id) => ({ id, feeCents: effectiveFee(own.get(id), standardCents) }));
    return {
      courseId: c.id,
      title: c.title,
      enrollmentCount: c.enrollment_count,
      instructorIds,
      payers: payerList,
      noPayer: instructorIds.length > 0 && payerList.length === 0,
    };
  });
}

export function filterCourseFeeRows(rows: CourseFeeRow[], filter: CourseFilter, query: string): CourseFeeRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) =>
    (filter === 'all' || (filter === 'withInstructors' ? r.instructorIds.length > 0 : r.noPayer))
    && (!q || r.title.toLowerCase().includes(q)));
}

export function buildInstructorFeeRows(
  instructors: OverviewInstructor[],
  courses: OverviewCourse[],
  links: OverviewLink[],
  payers: Map<string, ReadonlySet<string>>,
  standardCents: number,
): InstructorFeeRowView[] {
  const titles = new Map(courses.map((c) => [c.id, c.title]));
  return instructors.map((p) => ({
    id: p.id,
    label: instructorLabel(p),
    ownFeeCents: p.instructor_fee_cents,
    feeCents: effectiveFee(p.instructor_fee_cents, standardCents),
    courses: links
      .filter((l) => l.user_id === p.id && titles.has(l.course_id))
      .map((l) => ({ courseId: l.course_id, title: titles.get(l.course_id)!, pays: payers.get(l.course_id)?.has(p.id) ?? false }))
      .sort((a, b) => Number(b.pays) - Number(a.pays) || a.title.localeCompare(b.title)),
  }));
}
