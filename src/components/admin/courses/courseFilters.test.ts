import { describe, it, expect } from 'vitest';
import { courseLanguages, filterCourses, hasActiveCourseFilters, NO_COURSE_FILTERS } from './courseFilters';

const courses = [
  { id: 'a', is_published: true, language: 'sv' },
  { id: 'b', is_published: false, language: 'sv' },
  { id: 'c', is_published: true, language: 'en' },
];
const selfPaced = new Set(['a', 'c']);
const ids = (xs: { id: string }[]) => xs.map(x => x.id);

describe('filterCourses', () => {
  it('returns everything without filters', () => {
    expect(ids(filterCourses(courses, NO_COURSE_FILTERS, selfPaced))).toEqual(['a', 'b', 'c']);
    expect(hasActiveCourseFilters(NO_COURSE_FILTERS)).toBe(false);
  });

  it('filters on status', () => {
    expect(ids(filterCourses(courses, { ...NO_COURSE_FILTERS, status: 'published' }, selfPaced))).toEqual(['a', 'c']);
    expect(ids(filterCourses(courses, { ...NO_COURSE_FILTERS, status: 'draft' }, selfPaced))).toEqual(['b']);
  });

  it('filters on language', () => {
    expect(ids(filterCourses(courses, { ...NO_COURSE_FILTERS, language: 'en' }, selfPaced))).toEqual(['c']);
  });

  it('filters on pacing: self-paced = has a self-paced cohort', () => {
    expect(ids(filterCourses(courses, { ...NO_COURSE_FILTERS, pacing: 'selfPaced' }, selfPaced))).toEqual(['a', 'c']);
    expect(ids(filterCourses(courses, { ...NO_COURSE_FILTERS, pacing: 'scheduled' }, selfPaced))).toEqual(['b']);
  });

  it('combines filters', () => {
    const f = { status: 'published' as const, language: 'sv', pacing: 'selfPaced' as const };
    expect(ids(filterCourses(courses, f, selfPaced))).toEqual(['a']);
    expect(hasActiveCourseFilters(f)).toBe(true);
  });
});

describe('courseLanguages', () => {
  it('lists unique languages, sorted', () => {
    expect(courseLanguages(courses)).toEqual(['en', 'sv']);
  });
});
