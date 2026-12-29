import { parseDesignTokens, type DesignTokens } from './designTokens';

/** Key in `admin_settings` (publicly readable – the content is not secret). */
export const CUSTOM_PRESETS_KEY = 'custom_design_presets';
export const CUSTOM_PRESETS_QUERY_KEY = ['custom-design-presets'] as const;
export const MAX_CUSTOM_PRESETS = 50;
export const MAX_PRESET_NAME_LENGTH = 60;
/** Prefix on `tokens.preset` when a custom preset is chosen (built-in presets have no prefix). */
export const CUSTOM_PRESET_PREFIX = 'custom:';

export type CustomPreset = { id: string; name: string; tokens: DesignTokens };

export function customPresetRef(id: string): string {
  return `${CUSTOM_PRESET_PREFIX}${id}`;
}

/** The id from a `tokens.preset` value, or null if it is not a custom preset. */
export function customPresetIdFromRef(ref: string | undefined): string | null {
  return ref && ref.startsWith(CUSTOM_PRESET_PREFIX) ? ref.slice(CUSTOM_PRESET_PREFIX.length) : null;
}

export function cleanPresetName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_PRESET_NAME_LENGTH);
}

/** Tokens stored in a preset: without the preset marker and without older per-page heroes. */
function presetTokens(tokens: DesignTokens): DesignTokens {
  return parseDesignTokens(JSON.stringify({ ...tokens, preset: undefined, pageHeroes: undefined }));
}

/**
 * Crash-safe: missing/broken value ⇒ empty list. Entries without a valid id or name,
 * duplicate ids and entries over the limit are skipped. Tokens go through `parseDesignTokens`.
 */
export function parseCustomPresets(raw: string | null | undefined): CustomPreset[] {
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!parsed || typeof parsed !== 'object') return [];
  const doc = parsed as { v?: unknown; presets?: unknown };
  if (doc.v !== 1 || !Array.isArray(doc.presets)) return [];
  const seen = new Set<string>();
  const out: CustomPreset[] = [];
  for (const p of doc.presets) {
    if (out.length >= MAX_CUSTOM_PRESETS) break;
    if (!p || typeof p !== 'object') continue;
    const { id, name, tokens } = p as { id?: unknown; name?: unknown; tokens?: unknown };
    if (typeof id !== 'string' || !id || id.includes(':') || seen.has(id)) continue;
    if (typeof name !== 'string') continue;
    const cleanName = cleanPresetName(name);
    if (!cleanName) continue;
    if (!tokens || typeof tokens !== 'object') continue;
    seen.add(id);
    out.push({ id, name: cleanName, tokens: presetTokens(parseDesignTokens(JSON.stringify(tokens))) });
  }
  return out;
}

export function serializeCustomPresets(presets: CustomPreset[]): string {
  return JSON.stringify({ v: 1, presets });
}

export function newCustomPresetId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Adds a preset of the current theme. Null if the list is full or the name is empty. */
export function addCustomPreset(
  list: CustomPreset[], name: string, tokens: DesignTokens, id: string = newCustomPresetId(),
): CustomPreset[] | null {
  const clean = cleanPresetName(name);
  if (!clean || list.length >= MAX_CUSTOM_PRESETS) return null;
  return [...list, { id, name: clean, tokens: presetTokens(tokens) }];
}

export function renameCustomPreset(list: CustomPreset[], id: string, name: string): CustomPreset[] | null {
  const clean = cleanPresetName(name);
  if (!clean || !list.some((p) => p.id === id)) return null;
  return list.map((p) => (p.id === id ? { ...p, name: clean } : p));
}

export function removeCustomPreset(list: CustomPreset[], id: string): CustomPreset[] {
  return list.filter((p) => p.id !== id);
}
