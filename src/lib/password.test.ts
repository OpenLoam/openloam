import { describe, it, expect } from 'vitest';
import { isPasswordValid } from './password';

describe('isPasswordValid', () => {
  it('accepts at least 8 characters with letters and digits', () => {
    expect(isPasswordValid('abcdefg1')).toBe(true);
    expect(isPasswordValid('Sommar2026!')).toBe(true);
  });

  it('rejects too short passwords', () => {
    expect(isPasswordValid('abc1234')).toBe(false);
  });

  it('rejects passwords without digits or without letters', () => {
    expect(isPasswordValid('abcdefgh')).toBe(false);
    expect(isPasswordValid('12345678')).toBe(false);
  });

  it('counts only a–z as letters, like Supabase', () => {
    expect(isPasswordValid('åäöåäö12')).toBe(false);
  });
});
