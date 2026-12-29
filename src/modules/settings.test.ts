import { describe, it, expect } from 'vitest';
import {
  DEFAULT_MODULE_SETTINGS, EXTERNAL_MODULE_IDS, MODULE_IDS, parseModuleSettings, serializeModuleSettings,
} from './settings';

describe('parseModuleSettings', () => {
  it('gives the default (everything on) for an empty value', () => {
    expect(parseModuleSettings(null)).toEqual(DEFAULT_MODULE_SETTINGS);
    expect(parseModuleSettings(undefined)).toEqual(DEFAULT_MODULE_SETTINGS);
    expect(parseModuleSettings('')).toEqual(DEFAULT_MODULE_SETTINGS);
  });

  it('gives the default for broken JSON', () => {
    expect(parseModuleSettings('{inte json')).toEqual(DEFAULT_MODULE_SETTINGS);
  });

  it('gives the default for an unknown version or wrong shape', () => {
    expect(parseModuleSettings(JSON.stringify({ v: 2, enabled: { blog: false } }))).toEqual(DEFAULT_MODULE_SETTINGS);
    expect(parseModuleSettings('null')).toEqual(DEFAULT_MODULE_SETTINGS);
    expect(parseModuleSettings('42')).toEqual(DEFAULT_MODULE_SETTINGS);
  });

  it('has all modules enabled by default', () => {
    for (const id of MODULE_IDS) expect(DEFAULT_MODULE_SETTINGS.enabled[id]).toBe(true);
  });

  it('fills in missing fields as on and ignores unknown/invalid ones', () => {
    const s = parseModuleSettings(JSON.stringify({ v: 1, enabled: { blog: false, courses: 'nej', okand: false } }));
    expect(s.enabled.blog).toBe(false);
    expect(s.enabled.courses).toBe(true);
    expect(s.enabled.services).toBe(true);
    expect('okand' in s.enabled).toBe(false);
  });

  it('tolerates a missing enabled object', () => {
    expect(parseModuleSettings(JSON.stringify({ v: 1 }))).toEqual(DEFAULT_MODULE_SETTINGS);
    expect(parseModuleSettings(JSON.stringify({ v: 1, enabled: 'x' }))).toEqual(DEFAULT_MODULE_SETTINGS);
  });

  it('round trip via serialize', () => {
    const s = parseModuleSettings(JSON.stringify({ v: 1, enabled: { events: false } }));
    expect(parseModuleSettings(serializeModuleSettings(s))).toEqual(s);
  });

  it('tolerates saved JSON with the removed module bookings', () => {
    const raw = JSON.stringify({ v: 1, enabled: { bookings: false, blog: false } });
    const s = parseModuleSettings(raw);
    expect(s.enabled.blog).toBe(false);
    expect('bookings' in s.enabled).toBe(false);
    expect(serializeModuleSettings(s)).not.toContain('bookings');
  });

  it('saved JSON from before the payments module gives payments on', () => {
    const s = parseModuleSettings(JSON.stringify({ v: 1, enabled: { blog: false } }));
    expect(s.enabled.payments).toBe(true);
  });
  it('never reads or writes modules whose switch is stored elsewhere', () => {
    for (const id of EXTERNAL_MODULE_IDS) {
      expect(MODULE_IDS as readonly string[]).not.toContain(id);
      const s = parseModuleSettings(JSON.stringify({ v: 1, enabled: { [id]: true, blog: false } }));
      expect(id in s.enabled).toBe(false);
      const smuggled = { ...s, enabled: { ...s.enabled, [id]: true } };
      expect(JSON.parse(serializeModuleSettings(smuggled))).toEqual({ v: 1, enabled: s.enabled });
    }
  });
});
