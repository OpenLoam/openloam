import { sameJson } from '@/lib/undoHistory';
import { BLOCK_DEFS } from './defs';
import type { Block } from './parse';

type Values = Record<string, unknown>;
const changedKeys = (a: Values, b: Values) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !sameJson(a[k], b[k]));

/**
 * The text field in a block that an edit was typed in, so that typing becomes one undo step.
 * null for choices, icons and list changes (add, move, remove), which are steps of their own.
 */
export function typedFieldKey(before: Block | undefined, after: Block | undefined): string | null {
  if (!before || !after || before.type !== after.type) return null;
  const names = changedKeys(before.props, after.props);
  if (names.length !== 1) return null;
  const [name] = names;
  if (BLOCK_DEFS[before.type]?.fields.find((f) => f.name === name)?.kind === 'choice') return null;
  const a = before.props[name];
  const b = after.props[name];
  if (!Array.isArray(a) || !Array.isArray(b)) return `${after.id}:${name}`;
  if (a.length !== b.length) return null;
  const rows = b.flatMap((_, i) => (sameJson(a[i], b[i]) ? [] : [i]));
  if (rows.length !== 1) return null;
  const [i] = rows;
  const parts = changedKeys(a[i] as Values, b[i] as Values);
  return parts.length === 1 && parts[0] !== 'icon' ? `${after.id}:${name}.${i}.${parts[0]}` : null;
}

/** The block to show after undo/redo: the first one that came back or changed; null if only the order or a removal differs. */
export function changedBlockId(before: Block[], after: Block[]): string | null {
  return after.find((b) => !sameJson(b, before.find((x) => x.id === b.id)))?.id ?? null;
}
