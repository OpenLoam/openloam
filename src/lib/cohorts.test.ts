import { describe, it, expect } from 'vitest';
import { cohortDisplayName, cohortDripBase, cohortStartDate } from './cohorts';

describe('cohortDisplayName', () => {
  it('uses its own name', () => {
    expect(cohortDisplayName({ name: 'VT 2027', self_paced: false }, 'Självstudier')).toBe('VT 2027');
    expect(cohortDisplayName({ name: 'Eget', self_paced: true }, 'Självstudier')).toBe('Eget');
  });
  it('falls back to the self-paced label without a name', () => {
    expect(cohortDisplayName({ name: '  ', self_paced: true }, 'Självstudier')).toBe('Självstudier');
    expect(cohortDisplayName({ name: '', self_paced: true }, 'Self-paced')).toBe('Self-paced');
  });
  it('gives an empty string for an ordinary cohort without a name', () => {
    expect(cohortDisplayName({ name: '', self_paced: false }, 'Självstudier')).toBe('');
  });
});

describe('cohortDripBase', () => {
  it('self-paced counts from enrollment even with the wrong drip_base', () => {
    expect(cohortDripBase({ self_paced: true, drip_base: 'cohort_start' })).toBe('enrolled_at');
  });
  it('follows drip_base otherwise', () => {
    expect(cohortDripBase({ drip_base: 'enrolled_at' })).toBe('enrolled_at');
    expect(cohortDripBase({ drip_base: 'cohort_start' })).toBe('cohort_start');
    expect(cohortDripBase(null)).toBe('cohort_start');
  });
});

describe('cohortStartDate', () => {
  it('tolerates null and hides the start date for self-paced', () => {
    expect(cohortStartDate({ start_date: null })).toBeNull();
    expect(cohortStartDate({ start_date: '2027-01-10', self_paced: true })).toBeNull();
    expect(cohortStartDate({ start_date: '2027-01-10' })).toBe('2027-01-10');
  });
});
