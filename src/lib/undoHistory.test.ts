import { describe, expect, it } from 'vitest';
import {
  createHistory, endGroup, GROUP_MAX_MS, GROUP_PAUSE_MS, HISTORY_LIMIT, pushState, redo, replaceState, sameJson, undo,
} from './undoHistory';

const start = () => createHistory({ text: '' });
const type = (h: ReturnType<typeof start>, text: string, at: number, key: string | null = 'a') => pushState(h, { text }, key, at);

describe('undoHistory', () => {
  it('typing in one field without a pause is one step', () => {
    const h = type(type(type(start(), 'a', 0), 'ab', 500), 'abc', 900);
    expect(h.past).toHaveLength(1);
    expect(undo(h).present.text).toBe('');
    expect(redo(undo(h)).present.text).toBe('abc');
  });

  it('a pause, another field, an own step and very long typing start a new step', () => {
    const h = type(start(), 'a', 0);
    expect(type(h, 'ab', GROUP_PAUSE_MS + 1).past).toHaveLength(2);
    expect(type(h, 'ab', 10, 'b').past).toHaveLength(2);
    expect(type(h, 'ab', 10, null).past).toHaveLength(2);
    expect(type(type(start(), 'a', 0, null), 'ab', 10, null).past).toHaveLength(2);
    let long = start();
    for (let at = 0; at <= GROUP_MAX_MS + 500; at += 500) long = type(long, `t${at}`, at);
    expect(long.past).toHaveLength(2);
  });

  it('an edit that changes nothing makes no step and keeps redo', () => {
    const h = undo(type(start(), 'a', 0));
    expect(type(h, '', 10)).toBe(h);
    expect(h.future).toHaveLength(1);
  });

  it('a real edit clears redo', () => expect(type(undo(type(start(), 'a', 0)), 'b', 10).future).toEqual([]));

  it('typing something and removing it leaves no step', () => {
    const h = type(type(start(), 'a', 0), '', 100);
    expect(h.past).toEqual([]);
    expect(type(h, 'b', 150).past).toHaveLength(1);
  });

  it('never merges typing across an undo or an ended group', () => {
    const h = type(type(start(), 'a', 0), 'ab', 10, null);
    expect(type(undo(h), 'ax', 20).past).toHaveLength(2);
    expect(type(endGroup(type(start(), 'a', 0)), 'ab', 10).past).toHaveLength(2);
  });

  it('is limited', () => {
    let h = start();
    for (let i = 1; i <= HISTORY_LIMIT + 5; i += 1) h = type(h, String(i), i, null);
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    expect(h.past[0].text).toBe('5');
  });

  it('replaces a state wherever it is, by identity', () => {
    const first = type(start(), 'sent', 0);
    const clean = { text: 'clean' };
    const later = type(first, 'later', 10, null);
    expect(undo(replaceState(later, first.present, clean)).present).toBe(clean);
    expect(redo(replaceState(undo(first), first.present, clean)).present).toBe(clean);
    expect(replaceState(first, first.present, clean).present).toBe(clean);
  });

  it('undo and redo at the ends do nothing', () => {
    const h = start();
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
  });
});

describe('sameJson', () => {
  it('ignores key order and undefined, but not array order or type', () => {
    expect(sameJson({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1, d: undefined })).toBe(true);
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(sameJson([1], [1, 2])).toBe(false);
    expect(sameJson({}, [])).toBe(false);
    expect(sameJson({ a: null }, {})).toBe(false);
    expect(sameJson('1', 1)).toBe(false);
  });
});
