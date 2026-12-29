import { describe, expect, it } from 'vitest';
import { csvField, toCsv } from './csv';

describe('csvField', () => {
  it('never lets a text start a formula', () => {
    for (const text of ['=1+1', '+46701234567', '-2+3', '@SUM(A1)', ' =1+1', '\t=1+1', '\r=1+1']) {
      expect(csvField(text).replace(/^"/, '').startsWith("'")).toBe(true);
    }
    expect(csvField('=HYPERLINK("https://example.com","Click")')).toBe(`"'=HYPERLINK(""https://example.com"",""Click"")"`);
  });

  it('leaves numbers and ordinary texts as they are', () => {
    expect(toCsv([[-100, '-100', '-1,5', 0, null, 'Anna-Lena', 'a=b', 'a@example.com']])).toBe('-100,-100,"-1,5",0,,Anna-Lena,a=b,a@example.com');
  });
});
