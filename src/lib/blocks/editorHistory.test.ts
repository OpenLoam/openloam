import { describe, expect, it } from 'vitest';
import { changedBlockId, typedFieldKey } from './editorHistory';
import { createBlock, type Block } from './parse';

const make = (type: string, props: Record<string, unknown> = {}): Block => {
  const b = createBlock(type);
  return { ...b, id: 'b', props: { ...b.props, ...props } };
};
const key = (type: string, a: Record<string, unknown>, b: Record<string, unknown>) => typedFieldKey(make(type, a), make(type, b));

describe('typedFieldKey', () => {
  it('text fields group per field, also in lists', () => {
    expect(key('hero', { title: 'a' }, { title: 'ab' })).toBe('b:title');
    expect(key('text', { html: '<p>a</p>' }, { html: '<p>ab</p>' })).toBe('b:html');
    const item = { icon: 'Star', title: 'x', text: 'y' };
    expect(key('features', { items: [item, item] }, { items: [item, { ...item, text: 'z' }] })).toBe('b:items.1.text');
  });

  it('choices, icons, list changes and several fields at once are own steps', () => {
    const item = { icon: 'Star', title: 'x', text: 'y' };
    const other = { icon: 'Heart', title: 'q', text: 'y' };
    expect(key('hero', { align: 'left' }, { align: 'center' })).toBeNull();
    expect(key('features', { items: [item] }, { items: [{ ...item, icon: 'Heart' }] })).toBeNull();
    expect(key('features', { items: [item] }, { items: [item, item] })).toBeNull();
    expect(key('features', { items: [item, other] }, { items: [other, item] })).toBeNull();
    expect(key('hero', { title: 'a', subtitle: 'a' }, { title: 'b', subtitle: 'b' })).toBeNull();
    expect(typedFieldKey(undefined, make('hero'))).toBeNull();
  });
});

describe('changedBlockId', () => {
  const a = { ...make('hero'), id: 'a' };
  const b = { ...make('text'), id: 'b' };
  it('finds what came back or changed', () => {
    expect(changedBlockId([a], [a, b])).toBe('b');
    expect(changedBlockId([a, b], [a, { ...b, props: { html: 'x' } }])).toBe('b');
    expect(changedBlockId([a, b], [b, a])).toBeNull();
    expect(changedBlockId([a, b], [a])).toBeNull();
  });
});
