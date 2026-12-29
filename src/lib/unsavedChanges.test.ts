import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { answerLeave, confirmLeave, registerUnsavedForm } from './leaveGuard';
import { forgetTypedInput, hasUnsavedChanges, noteInput, registerUnsaved, untilDone, watchTypedInput } from './unsavedChanges';

let stop: () => void;
beforeEach(() => { stop = watchTypedInput(); });
afterEach(() => { stop(); forgetTypedInput(); document.body.innerHTML = ''; });

const fire = (selector: string, event: string) =>
  document.querySelector(selector)!.dispatchEvent(new Event(event, { bubbles: true }));

describe('unsaved changes', () => {
  it('a form that registers counts until it is saved', () => {
    const first = registerUnsaved();
    const second = registerUnsaved();
    first();
    expect(hasUnsavedChanges()).toBe(true);
    second();
    expect(hasUnsavedChanges()).toBe(false);
  });

  it.each([
    ['typing in a field', '<input>', 'input', 'input'],
    ['typing in an editor', '<div contenteditable="true"><p>x</p></div>', 'p', 'input'],
    ['choosing in a list', '<select></select>', 'select', 'change'],
    ['a switch', '<button role="switch"><span></span></button>', 'span', 'click'],
    ['a button in a dialog', '<div role="dialog"><button>Bold</button></div>', 'button', 'click'],
  ])('%s counts until another page is opened', (_name, html, selector, event) => {
    document.body.innerHTML = html;
    expect(hasUnsavedChanges()).toBe(false);
    fire(selector, event);
    expect(hasUnsavedChanges()).toBe(true);
    forgetTypedInput();
    expect(hasUnsavedChanges()).toBe(false);
  });

  it('what the editor reports counts, although no input event fired', () => {
    noteInput();
    expect(hasUnsavedChanges()).toBe(true);
  });

  it('a running import counts until it is done, also after another page was opened, and after an error', async () => {
    let end: () => void = () => {};
    const work = untilDone(new Promise<string>((r) => { end = () => r('copied'); }));
    forgetTypedInput();
    expect(hasUnsavedChanges()).toBe(true);
    end();
    await expect(work).resolves.toBe('copied');
    expect(hasUnsavedChanges()).toBe(false);
    await expect(untilDone(Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(hasUnsavedChanges()).toBe(false);
  });

  it('looking around does not count, nor does the login form', () => {
    document.body.innerHTML = '<nav><button>Menu</button></nav><form data-nothing-to-save><input><button>Log in</button></form>';
    fire('nav button', 'click');
    fire('input', 'input');
    fire('form button', 'click');
    expect(hasUnsavedChanges()).toBe(false);
  });
});

it('a form that asks before it is left counts, until it is discarded or gone', () => {
  forgetTypedInput();
  const off = registerUnsavedForm();
  expect(hasUnsavedChanges()).toBe(true);
  confirmLeave(() => {});
  answerLeave(true);
  expect(hasUnsavedChanges()).toBe(false);
  document.dispatchEvent(new Event('pointerdown')); // still there and used
  expect(hasUnsavedChanges()).toBe(true);
  off();
  expect(hasUnsavedChanges()).toBe(false);
});
