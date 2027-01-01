import { describe, expect, it } from 'vitest';
import { pickOptions, quizSelection } from './quizOptions';

const nine = { options: 'abcdefghi'.split(''), correctIndex: 6 };
const many = (q: Parameters<typeof pickOptions>[0], n = 2000) => Array.from({ length: n }, () => pickOptions(q));

describe('the options a participant gets', () => {
  it('a question without the settings is shown as written, without the empty ones', () => {
    expect(pickOptions(nine)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(pickOptions({ options: ['a', ' ', 'c'], correctIndex: 2 })).toEqual([0, 2]);
    expect(pickOptions({ options: ['a', ''], correctIndex: 1 })).toEqual([0, 1]);
  });

  it('4 of 9: always the right one and 3 different others, and every option and place comes up', () => {
    const runs = many({ ...nine, showCount: 4 });
    for (const r of runs) {
      expect(r).toHaveLength(4);
      expect(new Set(r).size).toBe(4);
      expect(r).toContain(6);
    }
    expect(new Set(runs.flat()).size).toBe(9);
    // The right one is not given away by its place: about a quarter of the times in each.
    for (let place = 0; place < 4; place++) {
      const share = runs.filter((r) => r[place] === 6).length / runs.length;
      expect(share).toBeGreaterThan(0.18);
      expect(share).toBeLessThan(0.32);
    }
  });

  it('random order alone keeps all of them', () => {
    const runs = many({ ...nine, shuffle: true }, 50);
    for (const r of runs) expect([...r].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(runs.map(String)).size).toBeGreaterThan(1);
  });

  it('empty options are never picked, and too few or a broken number means all', () => {
    for (const r of many({ options: ['a', '', 'c', 'd', ''], correctIndex: 0, showCount: 2 }, 200)) {
      expect(r).not.toContain(1);
      expect(r).not.toContain(4);
    }
    expect(quizSelection({ options: ['a', 'b', 'c', ''], correctIndex: 0, showCount: 4 })).toEqual({ shown: 3, of: 3, random: false });
    for (const showCount of [1, 0, -1, 2.5, 99, NaN, '2' as unknown as number]) expect(pickOptions({ ...nine, showCount })).toHaveLength(9);
  });
});
