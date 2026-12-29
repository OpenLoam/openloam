import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { DEFAULT_TAX_PROFILE } from '@/lib/taxProfile';

vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: 'sv', setLanguage: vi.fn() }),
}));
vi.mock('@/hooks/useTaxProfile', () => ({
  useTaxProfile: () => ({ taxProfile: { ...DEFAULT_TAX_PROFILE, registered: true, rate: 25, pricesIncludeTax: true }, isLoaded: true }),
}));
const prefs = vi.hoisted(() => ({ currency: 'SEK' as 'SEK' | 'EUR' }));
vi.mock('@/hooks/useCurrencyPrefs', () => ({
  useCurrencyPrefs: () => {
    const isConverted = (c: string) => prefs.currency === 'EUR' && c === 'SEK';
    return {
      formatPrice: (cents: number, cur: string, _l: string, basis?: string) => `${cents / 100} ${cur}${basis === 'excl' ? ' exkl' : ''}`,
      isConverted,
      formatAmount: (cents: number, cur: string) => (isConverted(cur) ? `≈ ${Math.round(cents / 11.5) / 100} EUR` : `${cents / 100} ${cur}`),
    };
  },
}));

import { CouponPrice } from './CouponPrice';

describe('CouponPrice', () => {
  beforeEach(async () => { prefs.currency = 'SEK'; await i18n.changeLanguage('sv'); });

  it('private with percentage coupon: original price struck through, final price visible', () => {
    render(<CouponPrice originalCents={33333} coupon={{ discount_cents: 4999, final_price_cents: 28334 }} currency="SEK" isCompany={false} />);
    expect(screen.getByTestId('coupon-original')).toHaveTextContent('333.33 SEK');
    expect(screen.getByTestId('coupon-original')).toHaveClass('line-through');
    expect(screen.getByTestId('coupon-final')).toHaveTextContent('283.34 SEK');
    expect(screen.queryByTestId('coupon-charged')).toBeNull();
  });

  it('company: shows the amount to pay incl. VAT', () => {
    render(<CouponPrice originalCents={40000} coupon={{ discount_cents: 10000, final_price_cents: 30000 }} currency="SEK" isCompany />);
    expect(screen.getByTestId('coupon-final')).toHaveTextContent('300 SEK exkl');
    expect(screen.getByTestId('coupon-charged').textContent).toMatch(/Att betala inkl\. moms: 375/);
  });

  it('final price 0: Gratis, no tax row', () => {
    render(<CouponPrice originalCents={40000} coupon={{ discount_cents: 40000, final_price_cents: 0 }} currency="SEK" isCompany />);
    expect(screen.getByTestId('coupon-final')).toHaveTextContent('Gratis');
    expect(screen.queryByTestId('coupon-charged')).toBeNull();
  });

  it('course currency selected: no extra Debiteras row', () => {
    render(<CouponPrice originalCents={40000} coupon={{ discount_cents: 10000, final_price_cents: 30000 }} currency="SEK" isCompany />);
    expect(screen.getByTestId('coupon-charged')).toHaveTextContent('375 SEK');
    expect(screen.queryByTestId('coupon-charged-exact')).toBeNull();
  });

  it('other currency selected: ≈ amount on the row and exact amount in the course currency below', () => {
    prefs.currency = 'EUR';
    render(<CouponPrice originalCents={40000} coupon={{ discount_cents: 10000, final_price_cents: 30000 }} currency="SEK" isCompany />);
    expect(screen.getByTestId('coupon-charged')).toHaveTextContent(/Att betala inkl\. moms: ≈ 32\.61 EUR/);
    expect(screen.getByTestId('coupon-charged-exact').textContent).toMatch(/Debiteras i SEK: 375/);
  });

  it('hideFinal: private gives nothing at all, company only the incl. VAT row', () => {
    const coupon = { discount_cents: 10000, final_price_cents: 30000 };
    const { container, rerender } = render(<CouponPrice originalCents={40000} coupon={coupon} currency="SEK" isCompany={false} hideFinal />);
    expect(container).toBeEmptyDOMElement();
    rerender(<CouponPrice originalCents={40000} coupon={coupon} currency="SEK" isCompany hideFinal />);
    expect(screen.queryByTestId('coupon-final')).toBeNull();
    expect(screen.queryByTestId('coupon-original')).toBeNull();
    expect(screen.getByTestId('coupon-charged').textContent).toMatch(/Att betala inkl\. moms: 375/);
  });
});
