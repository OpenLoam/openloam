import { describe, it, expect } from 'vitest';
import { languageName } from './languageName';

describe('languageName', () => {
  it('gives the language\'s name in the visitor\'s language with a capital letter', () => {
    expect(languageName('en', 'sv')).toBe('Engelska');
    expect(languageName('sv', 'en')).toBe('Swedish');
    expect(languageName('de', 'sv')).toBe('Tyska');
  });

  it('falls back to the code for invalid codes', () => {
    expect(languageName('1', 'sv')).toBe('1');
    expect(languageName('', 'sv')).toBe('');
  });
});
