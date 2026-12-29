import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SETUP_GUIDE, doneCount, looksNew, parseSetupGuide, serializeSetupGuide, shouldAutoOpen, stepsDone,
} from './setupGuide';

describe('parseSetupGuide', () => {
  it('missing or broken value ⇒ pending', () => {
    expect(parseSetupGuide(null)).toEqual(DEFAULT_SETUP_GUIDE);
    expect(parseSetupGuide(undefined)).toEqual(DEFAULT_SETUP_GUIDE);
    expect(parseSetupGuide('')).toEqual(DEFAULT_SETUP_GUIDE);
    expect(parseSetupGuide('{inte json')).toEqual(DEFAULT_SETUP_GUIDE);
    expect(parseSetupGuide('42')).toEqual(DEFAULT_SETUP_GUIDE);
    expect(parseSetupGuide('null')).toEqual(DEFAULT_SETUP_GUIDE);
  });

  it('unknown version or status ⇒ pending', () => {
    expect(parseSetupGuide('{"v":2,"status":"completed"}')).toEqual(DEFAULT_SETUP_GUIDE);
    expect(parseSetupGuide('{"v":1,"status":"nonsens"}')).toEqual(DEFAULT_SETUP_GUIDE);
    expect(parseSetupGuide('{"v":1}')).toEqual(DEFAULT_SETUP_GUIDE);
  });

  it('reads valid statuses and round-trips via serialize', () => {
    for (const status of ['pending', 'skipped', 'completed'] as const) {
      expect(parseSetupGuide(serializeSetupGuide({ v: 1, status }))).toEqual({ v: 1, status });
    }
  });
});

describe('stepsDone', () => {
  it('nothing done on an empty site', () => {
    const d = stepsDone({ settings: {}, courseCount: 0 });
    expect(d).toMatchObject({ site: false, appearance: false, modules: false, course: false });
    expect(doneCount(d)).toEqual({ done: 0, total: 4 });
  });

  it('requires both name and contact email for the site step; whitespace does not count', () => {
    expect(stepsDone({ settings: { site_name: 'X' }, courseCount: 0 }).site).toBe(false);
    expect(stepsDone({ settings: { site_name: 'X', contact_email: '  ' }, courseCount: 0 }).site).toBe(false);
    expect(stepsDone({ settings: { site_name: 'X', contact_email: 'a@b.test' }, courseCount: 0 }).site).toBe(true);
  });

  it('appearance counts as done by a saved design or logo; course by at least one course', () => {
    expect(stepsDone({ settings: { design_tokens: '{}' }, courseCount: undefined }).appearance).toBe(true);
    expect(stepsDone({ settings: { logo_url: 'https://x/logo.png' }, courseCount: undefined }).appearance).toBe(true);
    expect(stepsDone({ settings: undefined, courseCount: 1 }).course).toBe(true);
    expect(stepsDone({ settings: undefined, courseCount: undefined }).course).toBe(false);
  });
});

describe('shouldAutoOpen', () => {
  const base = { isAdmin: true, isLoaded: true, guide: DEFAULT_SETUP_GUIDE, snoozed: false, looksNew: true };
  it('opens for admin when the guide is pending', () => {
    expect(shouldAutoOpen(base)).toBe(true);
  });
  it('does not open for instructors, before loading, after skip/completed or on "later"', () => {
    expect(shouldAutoOpen({ ...base, isAdmin: false })).toBe(false);
    expect(shouldAutoOpen({ ...base, isLoaded: false })).toBe(false);
    expect(shouldAutoOpen({ ...base, guide: { v: 1, status: 'skipped' } })).toBe(false);
    expect(shouldAutoOpen({ ...base, guide: { v: 1, status: 'completed' } })).toBe(false);
    expect(shouldAutoOpen({ ...base, snoozed: true })).toBe(false);
    expect(shouldAutoOpen({ ...base, looksNew: false })).toBe(false);
  });
});

describe('course module off', () => {
  it('the course step is not counted in the progress', () => {
    const d = stepsDone({ settings: {}, courseCount: 0, coursesEnabled: false });
    expect(doneCount(d, { coursesEnabled: false })).toEqual({ done: 0, total: 3 });
    expect(doneCount(d)).toEqual({ done: 0, total: 4 });
  });
});

describe('looksNew', () => {
  it('new site: no course and no saved design', () => {
    expect(looksNew({ settings: {}, courseCount: 0 })).toBe(true);
  });
  it('existing site: course or saved design ⇒ not new', () => {
    expect(looksNew({ settings: {}, courseCount: 2 })).toBe(false);
    expect(looksNew({ settings: { design_tokens: '{}' }, courseCount: 0 })).toBe(false);
  });
  it('unknown data never counts as new', () => {
    expect(looksNew({ settings: undefined, courseCount: 0 })).toBe(false);
    expect(looksNew({ settings: {}, courseCount: undefined })).toBe(false);
  });
  it('course module off: courses are ignored', () => {
    expect(looksNew({ settings: {}, courseCount: undefined, coursesEnabled: false })).toBe(true);
    expect(looksNew({ settings: { design_tokens: '{}' }, courseCount: undefined, coursesEnabled: false })).toBe(false);
  });
});
