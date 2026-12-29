import { describe, it, expect } from 'vitest';
import { DEFAULT_TEAM_MODE, instructorsLeftWhenDisabling, parseTeamMode, serializeTeamMode } from './teamMode';

describe('team mode', () => {
  it('is off by default and on a missing, broken or unknown value', () => {
    expect(parseTeamMode(null)).toEqual(DEFAULT_TEAM_MODE);
    expect(parseTeamMode('')).toEqual(DEFAULT_TEAM_MODE);
    expect(parseTeamMode('{trasig')).toEqual(DEFAULT_TEAM_MODE);
    expect(parseTeamMode('{"v":2,"enabled":true}')).toEqual(DEFAULT_TEAM_MODE);
    expect(parseTeamMode('{"v":1,"enabled":"ja"}')).toEqual(DEFAULT_TEAM_MODE);
    expect(parseTeamMode('[]')).toEqual(DEFAULT_TEAM_MODE);
  });

  it('is turned on only by an explicit true and survives a round trip', () => {
    expect(parseTeamMode('{"v":1,"enabled":true}')).toEqual({ v: 1, enabled: true });
    expect(parseTeamMode(serializeTeamMode({ v: 1, enabled: true })).enabled).toBe(true);
    expect(parseTeamMode(serializeTeamMode({ v: 1, enabled: false })).enabled).toBe(false);
  });

  it('warns only when team mode is turned off and instructors exist', () => {
    expect(instructorsLeftWhenDisabling(false, 3)).toBe(3);
    expect(instructorsLeftWhenDisabling(false, 0)).toBe(0);
    expect(instructorsLeftWhenDisabling(true, 3)).toBe(0);
  });
});
