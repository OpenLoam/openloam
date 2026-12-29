import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SITE_LOCK, parseSiteLock, isPathAllowedWhileLocked, hashToken,
  generatePreviewToken, findValidPreview, type SiteLock,
} from './siteLock';

describe('parseSiteLock', () => {
  it('falls back to an unlocked default on empty/broken/unknown version', () => {
    expect(parseSiteLock(null)).toEqual(DEFAULT_SITE_LOCK);
    expect(parseSiteLock('{inte json')).toEqual(DEFAULT_SITE_LOCK);
    expect(parseSiteLock(JSON.stringify({ v: 2, enabled: true }))).toEqual(DEFAULT_SITE_LOCK);
  });

  it('a text the admin has written is kept, also an empty one', () => {
    expect(parseSiteLock(JSON.stringify({ v: 1, title: '', message: 'Hej' }))).toMatchObject({ title: '', message: 'Hej' });
    expect(parseSiteLock(JSON.stringify({ v: 1, title: null }))).toMatchObject({ title: null, message: null });
  });

  it('requires enabled === true and filters out broken links', () => {
    const lock = parseSiteLock(JSON.stringify({ v: 1, enabled: 'true', previews: [{ id: 'a' }, null] }));
    expect(lock.enabled).toBe(false);
    expect(lock.previews).toEqual([]);
  });
});

describe('isPathAllowedWhileLocked', () => {
  it('lets admin, login, app and preview through', () => {
    for (const p of ['/admin', '/login', '/app', '/app/kurs/x', '/forhandsvisning/abc', '/avregistrering', '/integritet', '/villkor', '/terms', '/tillganglighet', '/accessibility']) {
      expect(isPathAllowedWhileLocked(p)).toBe(true);
    }
  });

  it('blocks public pages and prefix lookalikes', () => {
    for (const p of ['/', '/kurser', '/blogg/inlagg', '/kontakt', '/applikation', '/adminx']) {
      expect(isPathAllowedWhileLocked(p)).toBe(false);
    }
  });
});

describe('preview links', () => {
  it('matches a valid token and rejects wrong/expired', async () => {
    const token = generatePreviewToken();
    const hash = await hashToken(token);
    const base = { id: '1', label: 'x', hash, createdAt: new Date().toISOString() };
    const lock: SiteLock = { ...DEFAULT_SITE_LOCK, enabled: true, previews: [{ ...base, expiresAt: null }] };

    expect(await findValidPreview(lock, token)).not.toBeNull();
    expect(await findValidPreview(lock, token + 'x')).toBeNull();
    expect(await findValidPreview(lock, null)).toBeNull();

    const expired: SiteLock = { ...lock, previews: [{ ...base, expiresAt: new Date(Date.now() - 1000).toISOString() }] };
    expect(await findValidPreview(expired, token)).toBeNull();
  });

  it('token is url-safe and random', () => {
    const a = generatePreviewToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(a).not.toBe(generatePreviewToken());
  });
});
