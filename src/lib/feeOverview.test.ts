import { describe, it, expect } from 'vitest';
import { buildCourseFeeRows, buildInstructorFeeRows, filterCourseFeeRows } from './feeOverview';
import { coursesWithoutPayer, isMissingTable, payersByCourse } from './coursePayers';

const courses = [
  { id: 'a', title: 'Alpha', enrollment_count: 10 },
  { id: 'b', title: 'Beta', enrollment_count: 3 },
  { id: 'c', title: 'Gamma', enrollment_count: 0 },
];
const links = [
  { course_id: 'a', user_id: 'anna' },
  { course_id: 'a', user_id: 'bo' },
  { course_id: 'b', user_id: 'bo' },
];
const instructors = [
  { id: 'anna', name: 'Anna', email: null, instructor_fee_cents: 5000 },
  { id: 'bo', name: null, email: 'bo@example.com', instructor_fee_cents: null },
];
const payers = payersByCourse([{ course_id: 'a', user_id: 'anna' }, { course_id: 'a', user_id: 'bo' }]);

describe('fee overview', () => {
  it('lists every payer with their own or the standard fee, and flags courses nobody pays for', () => {
    const rows = buildCourseFeeRows(courses, links, payers, instructors, 2000);
    expect(rows[0]).toMatchObject({ courseId: 'a', payers: [{ id: 'anna', feeCents: 5000 }, { id: 'bo', feeCents: 2000 }], noPayer: false });
    expect(rows[1]).toMatchObject({ courseId: 'b', instructorIds: ['bo'], payers: [], noPayer: true });
    expect(rows[2]).toMatchObject({ courseId: 'c', instructorIds: [], noPayer: false });
  });

  it('filters on instructors, missing payers and title', () => {
    const rows = buildCourseFeeRows(courses, links, payers, instructors, 2000);
    expect(filterCourseFeeRows(rows, 'withInstructors', '').map((r) => r.courseId)).toEqual(['a', 'b']);
    expect(filterCourseFeeRows(rows, 'noPayer', '').map((r) => r.courseId)).toEqual(['b']);
    expect(filterCourseFeeRows(rows, 'all', 'gam').map((r) => r.courseId)).toEqual(['c']);
  });

  it('shows per instructor the linked courses, paid ones first', () => {
    const rows = buildInstructorFeeRows(instructors, courses, links, payers, 2000);
    expect(rows[1]).toMatchObject({ id: 'bo', label: 'bo@example.com', feeCents: 2000, ownFeeCents: null });
    expect(rows[1].courses).toEqual([
      { courseId: 'a', title: 'Alpha', pays: true },
      { courseId: 'b', title: 'Beta', pays: false },
    ]);
  });

  it('coursesWithoutPayer and isMissingTable', () => {
    expect(coursesWithoutPayer(['a', 'b', 'c'], links, payers)).toEqual(['b']);
    expect(isMissingTable({ code: 'PGRST205' })).toBe(true);
    expect(isMissingTable({ code: '42P01' })).toBe(true);
    expect(isMissingTable({ code: '23503' })).toBe(false);
    expect(isMissingTable(null)).toBe(false);
  });
});
