import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  answerLeave, confirmLeave, currentLeaveRequest, hasUnsavedForms, leavesView, registerUnsavedForm, sameFormValues,
} from './leaveGuard';

const cleanUp: (() => void)[] = [];
const register = (form = {}) => { const off = registerUnsavedForm(form); cleanUp.push(off); return off; };
afterEach(() => { answerLeave(false); cleanUp.splice(0).forEach((off) => off()); });

const unloadIsStopped = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};

describe('sameFormValues', () => {
  it('ignores what is saved the same: spaces, empty values, an empty paragraph, key order', () => {
    expect(sameFormValues(
      { a: 'x ', b: '', c: null, d: [], e: { de: { title: ' ' } }, f: '<p></p>', g: 1 },
      { g: 1, a: 'x' },
    )).toBe(true);
  });
  it('sees real changes', () => {
    expect(sameFormValues({ a: 'x' }, { a: 'y' })).toBe(false);
    expect(sameFormValues({ a: false }, {})).toBe(false);
    expect(sameFormValues({ a: 0 }, { a: null })).toBe(false);
    expect(sameFormValues({ a: ['x', 'y'] }, { a: ['y', 'x'] })).toBe(false);
    expect(sameFormValues({ a: '<p>x</p>' }, { a: '' })).toBe(false);
  });
});

describe('leavesView', () => {
  it('another page, or another tab or post in admin', () => {
    const admin = { pathname: '/admin', search: '?tab=betalningar' };
    expect(leavesView(admin, { pathname: '/kurser' })).toBe(true);
    expect(leavesView(admin, { pathname: '/admin', search: '?tab=avgifter' })).toBe(true);
    expect(leavesView(admin, { pathname: '/admin', search: '?edit=1' })).toBe(true);
    expect(leavesView(admin, { pathname: '/admin' })).toBe(false);
    expect(leavesView(admin, { pathname: '/admin', search: '?tab=betalningar&x=1' })).toBe(false);
    expect(leavesView(admin, { search: '?x=1' })).toBe(false);
  });
});

describe('confirmLeave', () => {
  it('leaves at once when nothing is unsaved', () => {
    const leave = vi.fn();
    confirmLeave(leave);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(currentLeaveRequest()).toBeNull();
    expect(unloadIsStopped()).toBe(false);
  });

  it('asks when something is, and leaves only after discarding', () => {
    const off = register();
    const leave = vi.fn();
    expect(unloadIsStopped()).toBe(true);
    confirmLeave(leave);
    answerLeave(false);
    expect(leave).not.toHaveBeenCalled();
    expect(hasUnsavedForms()).toBe(true);
    confirmLeave(leave);
    answerLeave(true);
    expect(leave).toHaveBeenCalledTimes(1);
    off();
    expect(unloadIsStopped()).toBe(false);
  });

  it('asks once for leaving in several steps, but again if the form stays and is used', () => {
    register();
    const second = vi.fn();
    confirmLeave(() => confirmLeave(second));
    answerLeave(true);
    expect(second).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('pointerdown'));
    confirmLeave(second);
    expect(second).toHaveBeenCalledTimes(1);
    expect(currentLeaveRequest()).not.toBeNull();
  });

  it('asks only about the form or the name that is left', () => {
    const dialog = {};
    register({ name: 'menu' });
    const leave = vi.fn();
    confirmLeave(leave, dialog);
    confirmLeave(leave, 'setup-guide');
    expect(leave).toHaveBeenCalledTimes(2);
    confirmLeave(leave, 'menu');
    expect(leave).toHaveBeenCalledTimes(2);
  });

  it('goes on by itself when everything was saved while the question was open', async () => {
    const off = register();
    const leave = vi.fn();
    confirmLeave(leave);
    off();
    await Promise.resolve();
    expect(leave).toHaveBeenCalledTimes(1);
    expect(currentLeaveRequest()).toBeNull();
  });
});
