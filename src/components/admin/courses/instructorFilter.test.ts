import { describe, expect, it } from 'vitest';
import { courseOptionLabel, filterCoursesByInstructor, instructorNamesForCourse } from './instructorFilter';

const courses = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const links = [
  { course_id: 'b', user_id: 'u1' },
  { course_id: 'c', user_id: 'u2' },
  { course_id: 'c', user_id: 'u1' },
];

describe('filterCoursesByInstructor', () => {
  it('shows all with "all"', () => {
    expect(filterCoursesByInstructor(courses, links, 'all').map(c => c.id)).toEqual(['a', 'b', 'c']);
  });
  it('shows courses without instructors with "none"', () => {
    expect(filterCoursesByInstructor(courses, links, 'none').map(c => c.id)).toEqual(['a']);
  });
  it('shows one instructor\'s courses, also shared ones', () => {
    expect(filterCoursesByInstructor(courses, links, 'u1').map(c => c.id)).toEqual(['b', 'c']);
    expect(filterCoursesByInstructor(courses, links, 'u2').map(c => c.id)).toEqual(['c']);
  });
  it('unknown instructor gives an empty list', () => {
    expect(filterCoursesByInstructor(courses, links, 'x')).toEqual([]);
  });
});

describe('course selector label', () => {
  const instructors = [
    { id: 'u1', name: 'Anna', email: 'anna@ex.test' },
    { id: 'u2', name: null, email: 'bo@ex.test' },
  ];
  it('name, otherwise email, only the course\'s instructors', () => {
    expect(instructorNamesForCourse('c', links, instructors)).toEqual(['Anna', 'bo@ex.test']);
    expect(instructorNamesForCourse('b', links, instructors)).toEqual(['Anna']);
    expect(instructorNamesForCourse('a', links, instructors)).toEqual([]);
  });
  it('instructors and count in parentheses', () => {
    expect(courseOptionLabel('Kom igång', 4, ['Anna'])).toBe('Kom igång (Anna, 4)');
    expect(courseOptionLabel('Kom igång', 4, ['Anna', 'Bo'])).toBe('Kom igång (Anna, Bo, 4)');
    expect(courseOptionLabel('Kom igång', 0, [])).toBe('Kom igång (0)');
  });
});
