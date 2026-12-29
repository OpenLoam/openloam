import { describe, expect, it } from 'vitest';
import { cohortGroup, courseGroup, groupCourses, localIsoDate, type CatalogCohort } from './courseCatalog';

const today = '2026-12-11';
const cohort = (over: Partial<CatalogCohort>): CatalogCohort => ({
  course_id: 'c1', start_date: '2027-01-10', end_date: null, self_paced: false, enrollment_open: true, ...over,
});

describe('cohortGroup', () => {
  it('an upcoming cohort is ongoing/upcoming', () => {
    expect(cohortGroup(cohort({}), today)).toBe('current');
  });
  it('a started cohort with an end date in the future is ongoing', () => {
    expect(cohortGroup(cohort({ start_date: '2026-11-01', end_date: '2027-02-01', enrollment_open: false }), today)).toBe('current');
  });
  it('an end date of today still counts as ongoing', () => {
    expect(cohortGroup(cohort({ start_date: '2026-11-01', end_date: today }), today)).toBe('current');
  });
  it('a passed end date is finished', () => {
    expect(cohortGroup(cohort({ start_date: '2026-09-01', end_date: '2026-11-30' }), today)).toBe('finished');
  });
  it('started without an end date and closed for enrollment is finished', () => {
    expect(cohortGroup(cohort({ start_date: '2026-09-01', enrollment_open: false }), today)).toBe('finished');
  });
  it('started without an end date but open for enrollment is ongoing', () => {
    expect(cohortGroup(cohort({ start_date: '2026-09-01', enrollment_open: true }), today)).toBe('current');
  });
  it('an open self-paced cohort is self-paced, a closed one is finished', () => {
    expect(cohortGroup(cohort({ self_paced: true, start_date: null }), today)).toBe('selfPaced');
    expect(cohortGroup(cohort({ self_paced: true, start_date: null, enrollment_open: false }), today)).toBe('finished');
  });
});

describe('courseGroup', () => {
  it('without cohorts the course is shown as ongoing', () => {
    expect(courseGroup([], today)).toBe('current');
  });
  it('ongoing wins over self-paced and finished', () => {
    expect(courseGroup([
      cohort({ self_paced: true, start_date: null }),
      cohort({ start_date: '2026-01-01', end_date: '2026-02-01' }),
      cohort({}),
    ], today)).toBe('current');
  });
  it('self-paced wins over finished', () => {
    expect(courseGroup([
      cohort({ start_date: '2026-01-01', end_date: '2026-02-01' }),
      cohort({ self_paced: true, start_date: null }),
    ], today)).toBe('selfPaced');
  });
  it('only finished cohorts give a finished course', () => {
    expect(courseGroup([cohort({ start_date: '2026-01-01', end_date: '2026-02-01' })], today)).toBe('finished');
  });
});

describe('groupCourses', () => {
  it('distributes the courses and keeps the order', () => {
    const courses = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    const cohorts = [
      cohort({ course_id: 'a', start_date: '2026-01-01', end_date: '2026-02-01' }),
      cohort({ course_id: 'b' }),
      cohort({ course_id: 'c', self_paced: true, start_date: null }),
    ];
    const g = groupCourses(courses, cohorts, today);
    expect(g.current.map(c => c.id)).toEqual(['b', 'd']);
    expect(g.selfPaced.map(c => c.id)).toEqual(['c']);
    expect(g.finished.map(c => c.id)).toEqual(['a']);
  });
});

describe('localIsoDate', () => {
  it('gives YYYY-MM-DD in local time', () => {
    expect(localIsoDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
