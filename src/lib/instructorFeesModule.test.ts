import { describe, it, expect } from 'vitest';
import { canToggleFees, feesTabVisible, type UnsettledFees } from './instructorFeesModule';

const ALL: UnsettledFees[] = ['loading', 'none', 'some', 'error'];

describe('feesTabVisible', () => {
  it('always shows in team mode while fees are charged', () => {
    for (const unsettled of ALL) expect(feesTabVisible({ teamMode: true, charging: true, unsettled })).toBe(true);
  });

  it('otherwise shows only while something is unsettled or could not be checked', () => {
    for (const [teamMode, charging] of [[true, false], [false, true], [false, false]]) {
      expect(ALL.filter((unsettled) => feesTabVisible({ teamMode, charging, unsettled }))).toEqual(['some', 'error']);
    }
  });
});

describe('canToggleFees', () => {
  it('requires team mode to turn on, never to turn off', () => {
    expect(canToggleFees({ teamMode: false, charging: false })).toBe(false);
    expect(canToggleFees({ teamMode: true, charging: false })).toBe(true);
    expect(canToggleFees({ teamMode: false, charging: true })).toBe(true);
  });
});
