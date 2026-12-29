import { describe, it, expect } from 'vitest';
import {
  parseCustomPresets, serializeCustomPresets, addCustomPreset, renameCustomPreset, removeCustomPreset,
  customPresetRef, customPresetIdFromRef, MAX_CUSTOM_PRESETS, MAX_PRESET_NAME_LENGTH,
} from './customPresets';
import { DEFAULT_TOKENS, parseDesignTokens } from './designTokens';

const tokens = { ...DEFAULT_TOKENS, colors: { ...DEFAULT_TOKENS.colors, primary: '#112233' } };

describe('parseCustomPresets', () => {
  it('gives an empty list for a missing or broken value', () => {
    expect(parseCustomPresets(null)).toEqual([]);
    expect(parseCustomPresets('')).toEqual([]);
    expect(parseCustomPresets('{inte json')).toEqual([]);
    expect(parseCustomPresets('42')).toEqual([]);
    expect(parseCustomPresets('{"v":2,"presets":[]}')).toEqual([]);
    expect(parseCustomPresets('{"v":1,"presets":"x"}')).toEqual([]);
  });

  it('skips invalid entries, duplicate ids and empty names', () => {
    const raw = JSON.stringify({ v: 1, presets: [
      null, 'x', { id: 1, name: 'a', tokens }, { id: 'a:b', name: 'a', tokens },
      { id: 'ok', name: '  Bra   namn ', tokens },
      { id: 'ok', name: 'Dubblett', tokens },
      { id: 'tom', name: '   ', tokens },
      { id: 'utanTokens', name: 'x' },
    ] });
    const out = parseCustomPresets(raw);
    expect(out.map((p) => p.id)).toEqual(['ok']);
    expect(out[0].name).toBe('Bra namn');
    expect(out[0].tokens.colors.primary).toBe('#112233');
  });

  it('runs tokens through parseDesignTokens (broken fields get a default value)', () => {
    const raw = JSON.stringify({ v: 1, presets: [{ id: 'a', name: 'A', tokens: { v: 1, colors: { primary: 5 } } }] });
    expect(parseCustomPresets(raw)[0].tokens.colors.primary).toBe(DEFAULT_TOKENS.colors.primary);
  });

  it('limits name length and count', () => {
    const many = Array.from({ length: MAX_CUSTOM_PRESETS + 5 }, (_, i) => ({ id: `i${i}`, name: 'x'.repeat(200), tokens }));
    const out = parseCustomPresets(JSON.stringify({ v: 1, presets: many }));
    expect(out).toHaveLength(MAX_CUSTOM_PRESETS);
    expect(out[0].name).toHaveLength(MAX_PRESET_NAME_LENGTH);
  });

  it('round trip via serialize', () => {
    const list = addCustomPreset([], 'Mitt', tokens, 'id1')!;
    expect(parseCustomPresets(serializeCustomPresets(list))).toEqual(list);
  });
});

describe('changes', () => {
  it('add resets the preset marker and per-page heroes, and refuses an empty name/full list', () => {
    const withPreset = { ...tokens, preset: 'mint', pageHeroes: { om: { show: true } } };
    const list = addCustomPreset([], 'A', withPreset, 'a')!;
    expect(list[0].tokens.preset).toBeUndefined();
    expect(list[0].tokens.pageHeroes).toBeUndefined();
    expect(addCustomPreset([], '   ', tokens)).toBeNull();
    const full = Array.from({ length: MAX_CUSTOM_PRESETS }, (_, i) => ({ id: `i${i}`, name: 'n', tokens }));
    expect(addCustomPreset(full, 'extra', tokens)).toBeNull();
  });

  it('rename and remove', () => {
    const list = addCustomPreset([], 'A', tokens, 'a')!;
    expect(renameCustomPreset(list, 'a', ' B ')![0].name).toBe('B');
    expect(renameCustomPreset(list, 'saknas', 'B')).toBeNull();
    expect(renameCustomPreset(list, 'a', ' ')).toBeNull();
    expect(removeCustomPreset(list, 'a')).toEqual([]);
  });
});

describe('preset reference', () => {
  it('prefix and vice versa', () => {
    expect(customPresetRef('abc')).toBe('custom:abc');
    expect(customPresetIdFromRef('custom:abc')).toBe('abc');
    expect(customPresetIdFromRef('mint')).toBeNull();
    expect(customPresetIdFromRef(undefined)).toBeNull();
  });

  it('parseDesignTokens keeps the custom: string', () => {
    expect(parseDesignTokens(JSON.stringify({ v: 1, preset: 'custom:abc' })).preset).toBe('custom:abc');
  });
});
