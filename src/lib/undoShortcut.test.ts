import { describe, expect, it } from 'vitest';
import { undoShortcut } from './undoShortcut';

const press = (init: KeyboardEventInit, html = '<button></button>') => {
  document.body.innerHTML = html;
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  (document.body.querySelector('[data-t]') ?? document.body.firstElementChild!).dispatchEvent(e);
  return undoShortcut(e);
};

describe('undoShortcut', () => {
  it('recognises the shortcuts', () => {
    expect(press({ key: 'z', ctrlKey: true })).toBe('undo');
    expect(press({ key: 'z', metaKey: true })).toBe('undo');
    expect(press({ key: 'Z', metaKey: true, shiftKey: true })).toBe('redo');
    expect(press({ key: 'y', ctrlKey: true })).toBe('redo');
    expect(press({ key: 'y', metaKey: true })).toBeNull();
    expect(press({ key: 'z' })).toBeNull();
    expect(press({ key: 'z', ctrlKey: true, altKey: true })).toBeNull();
  });

  it('leaves text fields to the browser', () => {
    const undo = { key: 'z', ctrlKey: true };
    expect(press(undo, '<input>')).toBeNull();
    expect(press(undo, '<input type="url">')).toBeNull();
    expect(press(undo, '<textarea></textarea>')).toBeNull();
    expect(press(undo, '<div contenteditable="true"><p data-t></p></div>')).toBeNull();
    expect(press(undo, '<input type="checkbox">')).toBe('undo');
  });
});
