import { describe, it, expect } from 'vitest';
import { resolveStartTab } from './adminStartTab';
import { parseModuleSettings, serializeModuleSettings } from './settings';

const visible = (tabs: string[]) => (tab: string) => tabs.includes(tab);

describe('resolveStartTab', () => {
  it('uses the chosen tab when it is visible', () => {
    expect(resolveStartTab('tjanster', visible(['kurser', 'tjanster']), true)).toBe('tjanster');
  });

  it('falls back to Courses when the chosen tab is hidden (e.g. an instructor, or the module is off)', () => {
    expect(resolveStartTab('tjanster', visible(['kurser', 'deltagare']), false)).toBe('kurser');
    expect(resolveStartTab(undefined, visible(['kurser']), true)).toBe('kurser');
  });

  it('falls back to Settings for admins when Courses is hidden too', () => {
    expect(resolveStartTab('blogg', visible(['installningar']), true)).toBe('installningar');
  });
});

describe('defaultAdminTab in the module settings', () => {
  it('round-trips and is optional', () => {
    const s = parseModuleSettings(JSON.stringify({ v: 1, enabled: {}, defaultAdminTab: 'tjanster' }));
    expect(s.defaultAdminTab).toBe('tjanster');
    expect(parseModuleSettings(serializeModuleSettings(s))).toEqual(s);
    expect(parseModuleSettings(JSON.stringify({ v: 1, enabled: {} })).defaultAdminTab).toBeUndefined();
  });

  it('ignores anything that is not a plain tab id', () => {
    for (const bad of ['', 'KURSER', '../x', 42, null]) {
      expect(parseModuleSettings(JSON.stringify({ v: 1, enabled: {}, defaultAdminTab: bad })).defaultAdminTab).toBeUndefined();
    }
  });
});
