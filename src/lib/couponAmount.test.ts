import { describe, expect, it } from 'vitest';
import {
  centsToKronorInput,
  couponValueToInput,
  couponValueToStored,
  kronorToCents,
} from './couponAmount';

describe('kronorToCents', () => {
  it('converts whole kronor to öre', () => {
    expect(kronorToCents('50')).toBe(5000);
  });
  it('converts decimals', () => {
    expect(kronorToCents('49.5')).toBe(4950);
  });
  it('accepts decimal comma', () => {
    expect(kronorToCents('49,5')).toBe(4950);
  });
  it('rounds to whole öre', () => {
    expect(kronorToCents('19.999')).toBe(2000);
    expect(kronorToCents('0.004')).toBe(0);
    expect(kronorToCents('1.005')).toBe(101);
  });
  it('invalid value gives NaN', () => {
    expect(kronorToCents('')).toBeNaN();
    expect(kronorToCents('abc')).toBeNaN();
  });
});

describe('couponValueToStored', () => {
  it('fixed amount is saved in öre', () => {
    expect(couponValueToStored('fixed_amount', '50')).toBe(5000);
  });
  it('percent is left unchanged', () => {
    expect(couponValueToStored('percent', '20')).toBe(20);
  });
});

describe('editing shows kronor', () => {
  it('öre ⇒ kronor for a fixed amount', () => {
    expect(centsToKronorInput(5000)).toBe('50');
    expect(couponValueToInput('fixed_amount', 4950)).toBe('49.5');
  });
  it('percent is shown unchanged', () => {
    expect(couponValueToInput('percent', 20)).toBe('20');
  });
  it('round trip kronor ⇒ öre ⇒ kronor', () => {
    const stored = couponValueToStored('fixed_amount', '49,5');
    expect(couponValueToInput('fixed_amount', stored)).toBe('49.5');
  });
});
