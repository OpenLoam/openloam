import { describe, expect, it } from 'vitest';
import { functionErrorText, readFunctionError } from './functionError';

const t = (key: string) => `[${key}]`;
const COURSE = '[common:functionErrors.course_not_found]';

describe('functionErrorText', () => {
  it('translates the code next to an old text', () => {
    expect(functionErrorText(t, { error: 'Kursen hittades inte.', code: 'course_not_found' })).toBe(COURSE);
  });
  it('translates a code in error', () => {
    expect(functionErrorText(t, { error: 'course_not_found' })).toBe(COURSE);
  });
  it('shows the text of a function without codes, or with a code newer than the page', () => {
    expect(functionErrorText(t, { error: 'Kursen hittades inte.' })).toBe('Kursen hittades inte.');
    expect(functionErrorText(t, { error: 'Något nytt.', code: 'brand_new' })).toBe('Något nytt.');
  });
  it('never shows a raw code or anything that is not text', () => {
    for (const body of [{ error: 'brand_new' }, { code: 'brand_new' }, { error: 'constructor' }, { error: { a: 1 } }, {}, null, undefined, 'x']) {
      expect(functionErrorText(t, body)).toBeNull();
    }
  });
  it('shows the technical text of an unexpected error only where asked', () => {
    const body = { error: 'Error: Charge already refunded', code: 'internal_error' };
    expect(functionErrorText(t, body)).toBe('[common:functionErrors.internal_error]');
    expect(functionErrorText(t, body, { detail: true })).toBe('[common:functionErrors.internal_error] (Error: Charge already refunded)');
    expect(functionErrorText(t, { error: 'internal_error' }, { detail: true })).toBe('[common:functionErrors.internal_error]');
  });
});

describe('readFunctionError', () => {
  const failed = (body: unknown) => ({ context: new Response(JSON.stringify(body)) });
  it('prefers code, then error', async () => {
    expect((await readFunctionError(failed({ error: 'Text.', code: 'bad_request' }))).code).toBe('bad_request');
    expect((await readFunctionError(failed({ error: 'daily_limit', remaining: 2 })))).toEqual({ code: 'daily_limit', payload: { error: 'daily_limit', remaining: 2 } });
  });
  it('falls back for the gateway and for no answer', async () => {
    expect((await readFunctionError(failed({ code: 'NOT_FOUND', message: 'x' }))).code).toBe('failed');
    expect(await readFunctionError(new Error('x'))).toEqual({ code: 'failed', payload: {} });
  });
});
