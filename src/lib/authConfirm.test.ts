import { describe, it, expect } from 'vitest';
import { parseConfirmParams, resolveNext } from './authConfirm';
import { isPathAllowedWhileLocked } from './siteLock';

describe('parseConfirmParams', () => {
  it('reads token_hash, type and next', () => {
    expect(parseConfirmParams('?token_hash=abc123&type=signup&next=/app/kurs/x')).toEqual({
      tokenHash: 'abc123', type: 'signup', next: '/app/kurs/x',
    });
  });
  it('default per type when next is missing', () => {
    expect(parseConfirmParams('?token_hash=a&type=signup')?.next).toBe('/app');
    expect(parseConfirmParams('?token_hash=a&type=recovery')?.next).toBe('/nytt-losenord');
  });
  it('rejects missing token, missing or unknown type', () => {
    expect(parseConfirmParams('?type=signup')).toBeNull();
    expect(parseConfirmParams('?token_hash=a')).toBeNull();
    expect(parseConfirmParams('?token_hash=a&type=admin')).toBeNull();
    expect(parseConfirmParams('?token_hash=a%20b&type=signup')).toBeNull();
  });
});

describe('resolveNext', () => {
  it.each([
    'https://evil.example/x', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/a b', '',
  ])('rejects unsafe next %j', (bad) => {
    expect(resolveNext(bad, 'signup')).toBe('/app');
    expect(resolveNext(bad, 'recovery')).toBe('/nytt-losenord');
  });
  it('lets internal paths through but not loops', () => {
    expect(resolveNext('/app/profil', 'recovery')).toBe('/app/profil');
    expect(resolveNext('/auth/confirm?x=1', 'signup')).toBe('/app');
  });
});

describe('locked mode', () => {
  it('/auth/confirm is open', () => {
    expect(isPathAllowedWhileLocked('/auth/confirm')).toBe(true);
  });
});
