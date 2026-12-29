import { useTranslation } from 'react-i18next';
import { useCurrencyPrefs } from '@/hooks/useCurrencyPrefs';
import { useLanguage } from '@/hooks/useLanguage';
import { useTaxProfile } from '@/hooks/useTaxProfile';
import { couponPriceBreakdown, type ValidCoupon } from '@/lib/couponPrice';
import { formatCurrency } from '@/lib/formatDate';
import { taxApplies, taxName, type PriceBasis } from '@/lib/taxProfile';

/**
 * Regular price struck through with the final price after coupon next to it, for the course and service pages.
 * Companies also get the amount to pay including tax, as Stripe charges it.
 */
export function CouponPrice({ originalCents, coupon, currency, isCompany, hideFinal = false }: {
  originalCents: number;
  coupon: ValidCoupon;
  currency: string | null | undefined;
  isCompany: boolean;
  /** Hide regular price/final price (when the purchase type buttons and coupon row already show them); only the tax line remains. */
  hideFinal?: boolean;
}) {
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  const { formatPrice, formatAmount, isConverted } = useCurrencyPrefs();
  const { taxProfile } = useTaxProfile();
  const cur = currency ?? 'SEK';
  const basis: PriceBasis | undefined = isCompany ? 'excl' : undefined;
  const b = couponPriceBreakdown(originalCents, coupon, isCompany, taxProfile, cur);
  const showCharged = isCompany && taxApplies(taxProfile) && !b.isFree;
  if (hideFinal && !showCharged && !b.roundedToFree) return null;
  return (
    <div className="space-y-1" data-testid="coupon-price">
      {!hideFinal && <div className="flex items-baseline gap-3">
        <span className="text-sm text-muted-foreground line-through" data-testid="coupon-original">
          {formatPrice(b.originalCents, cur, language, basis)}
        </span>
        <span className="text-xl font-bold text-foreground" data-testid="coupon-final">
          {b.isFree ? t('free') : formatPrice(b.finalCents, cur, language, basis)}
        </span>
      </div>}
      {b.roundedToFree && (
        <p className="text-xs text-muted-foreground" data-testid="coupon-rounded-free">{t('couponPrice.roundedToFree')}</p>
      )}
      {showCharged && (
        <div data-testid="coupon-charged">
          <p className="text-xs text-muted-foreground">
            {t('couponPrice.toPayInclTax', { tax: taxName(taxProfile, language), amount: formatAmount(b.chargedCents, cur, language) })}
          </p>
          {isConverted(cur) && (
            <p className="text-[11px] text-muted-foreground" data-testid="coupon-charged-exact">
              {t('couponPrice.chargedIn', { currency: cur, amount: formatCurrency(b.chargedCents, cur, language) })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
