import { useEffect, useState } from 'react';
import { expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { hasUnsavedForms } from '@/lib/leaveGuard';
import { useUnsavedForm } from './useUnsavedForm';

/** Like a dialog that is filled in an effect when it is opened. */
function useForm({ open, row }: { open: boolean; row: string }) {
  const [title, setTitle] = useState('');
  const form = useUnsavedForm({ title }, { open });
  const { loaded } = form;
  useEffect(() => { if (open) { setTitle(row); loaded(); } }, [open, row, loaded]);
  return { ...form, setTitle };
}

it('compares with what was loaded: undone by hand is not a change', () => {
  const { result, rerender, unmount } = renderHook(useForm, { initialProps: { open: false, row: 'One' } });
  rerender({ open: true, row: 'One' });
  expect([result.current.dirty, hasUnsavedForms()]).toEqual([false, false]);
  act(() => result.current.setTitle('Two'));
  expect([result.current.dirty, hasUnsavedForms()]).toEqual([true, true]);
  act(() => result.current.setTitle('One '));
  expect([result.current.dirty, hasUnsavedForms()]).toEqual([false, false]);
  // Loaded again with another row
  rerender({ open: true, row: 'Three' });
  expect(result.current.dirty).toBe(false);
  act(() => result.current.setTitle('Four'));
  expect(hasUnsavedForms()).toBe(true);
  // Closed or taken away: no registration is left.
  rerender({ open: false, row: 'Three' });
  expect(hasUnsavedForms()).toBe(false);
  rerender({ open: true, row: 'Three' });
  act(() => result.current.setTitle('Five'));
  unmount();
  expect(hasUnsavedForms()).toBe(false);
});

it('what is typed while a save is running is still unsaved', () => {
  const { result } = renderHook(useForm, { initialProps: { open: true, row: 'One' } });
  act(() => result.current.setTitle('Two'));
  const { saved } = result.current; // the save starts here
  act(() => result.current.setTitle('Two and a half'));
  act(() => saved());
  expect(result.current.dirty).toBe(true);
  act(() => result.current.setTitle('Two'));
  expect(result.current.dirty).toBe(false);
});
