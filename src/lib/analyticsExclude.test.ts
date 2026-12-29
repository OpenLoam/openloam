import { describe, it, expect } from 'vitest';
import { isAnalyticsExcludedPath } from './analyticsExclude';

describe('Analytics exclusions', () => {
  it('skips /auth/confirm', () => {
    expect(isAnalyticsExcludedPath('/auth/confirm')).toBe(true);
    expect(isAnalyticsExcludedPath('/auth/confirm/')).toBe(true);
  });
  it('other pages are tracked as before', () => {
    expect(isAnalyticsExcludedPath('/')).toBe(false);
    expect(isAnalyticsExcludedPath('/auth/confirmed')).toBe(false);
  });
});
