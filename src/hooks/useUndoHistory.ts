import { useMemo, useReducer } from 'react';
import {
  createHistory, endGroup, pushState, redo, replaceState, undo, type History,
} from '@/lib/undoHistory';

type EditKey<T> = string | null | ((before: T, after: T) => string | null);
type Action<T> =
  | { type: 'edit'; update: (state: T) => T; key: EditKey<T>; at: number }
  | { type: 'undo' | 'redo' | 'endGroup' }
  | { type: 'reset'; state: T }
  | { type: 'replace'; from: T; to: T };

function reducer<T>(h: History<T>, action: Action<T>): History<T> {
  switch (action.type) {
    case 'edit': {
      const next = action.update(h.present);
      return pushState(h, next, typeof action.key === 'function' ? action.key(h.present, next) : action.key, action.at);
    }
    case 'undo': return undo(h);
    case 'redo': return redo(h);
    case 'endGroup': return endGroup(h);
    case 'reset': return createHistory(action.state);
    case 'replace': return replaceState(h, action.from, action.to);
  }
}

/** Editor state with undo/redo. The functions are stable, and `edit` always works on the latest state. */
export function useUndoHistory<T>(initial: T) {
  const [history, dispatch] = useReducer(reducer<T>, initial, createHistory<T>);
  const actions = useMemo(() => ({
    edit: (update: (state: T) => T, key: EditKey<T> = null) => dispatch({ type: 'edit', update, key, at: Date.now() }),
    undo: () => dispatch({ type: 'undo' }),
    redo: () => dispatch({ type: 'redo' }),
    endGroup: () => dispatch({ type: 'endGroup' }),
    reset: (state: T) => dispatch({ type: 'reset', state }),
    replace: (from: T, to: T) => dispatch({ type: 'replace', from, to }),
  }), []);
  return { history, ...actions };
}
