import { route } from '@/lib/routes';
import { StarRating, StarRatingInput } from '@/components/StarRating';
import { shownLanguage } from '@/lib/shownLanguage';
import { useState, useEffect, useRef } from 'react';
import { EmbedGate } from '@/components/EmbedGate';
import { isPlatformCheckoutError } from '@/lib/checkoutErrors';
import { Helmet } from 'react-helmet-async';
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { isNotConfiguredError } from '@/lib/integrations';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { CouponPrice } from '@/components/CouponPrice';
import { StatusMessage } from '@/components/StatusMessage';
import { fieldErrorProps, useErrorFocus } from '@/hooks/useErrorFocus';
import { couponDisplayFinalCents } from '@/lib/couponPrice';
import { useTaxProfile } from '@/hooks/useTaxProfile';
import { companyNetPriceCents, taxApplies, taxName, type PriceBasis } from '@/lib/taxProfile';
import { useCurrencyPrefs } from '@/hooks/useCurrencyPrefs';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { WithdrawalConsent } from '@/components/WithdrawalConsent';
import { consentBlocksPurchase, consentBody, needsWithdrawalConsent } from '@/lib/withdrawalConsent';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Clock, Users, Loader2, CheckCircle, ShoppingCart, Tag, X, Star, Check, MessageSquare } from 'lucide-react';
import { siteConfig } from '@/config/site';
import { couponRefusalText, functionErrorText, type CouponRefusal } from '@/lib/functionError';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { toIframeSrc } from '@/lib/videoEmbed';
import { useModules } from '@/hooks/useModules';
import { ContactToBuy } from '@/components/ContactToBuy';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { InvoiceOrderForm } from '@/components/InvoiceOrderForm';
import { localized, withTranslations, type Translations } from '@/lib/contentTranslations';
import { fetchMeetingLink } from '@/lib/meetingLinks';
import { SERVICE_COLUMNS, SERVICE_COMPUTED_COLUMN } from '@/lib/publicColumns';
import { CONFIRM_POLL_MS, CONFIRM_TIMEOUT_MS } from '@/lib/signupStatus';
import { useTextLang } from '@/hooks/useTextLang';
import { PageTitle } from '@/components/PageTitle';

// Stored data value (reviews.display_name and admin notice), not UI text – must not depend on the visitor's language.
const ANONYMOUS_DISPLAY_NAME = 'Anonym';

type Service = {
  id: string;
  title: string;
  title_en: string | null;
  translations?: Translations;
  slug: string;
  description: string | null;
  description_en: string | null;
  body: string | null;
  body_en: string | null;
  service_type: 'coaching' | 'workshop' | 'package' | null;
  category_id: string | null;
  price_cents: number | null;
  currency: string;
  duration_minutes: number | null;
  max_participants: number | null;
  cover_image_url: string | null;
  has_company_calendar: boolean | null;
  price_company_cents: number | null;
  video_embed_url: string | null;
  allow_multiple_purchases: boolean;
  service_categories: { name: string; name_en: string | null; translations?: Translations } | null;
};

/** Full booking URL ⇒ calLink for the embed (https://cal.com/anvandare/slug → anvandare/slug). */
function toCalLink(url: string): string {
  return url.trim().replace(/^https?:\/\/(?:www\.|app\.)?cal\.(?:com|eu)\//, '');
}

/** Cal.com booking behind click-to-load: the bootstrap runs only once the visitor has allowed Cal.com. */
function CalInlineEmbed({ calLink }: { calLink: string }) {
  return (
    <div style={{ minHeight: 600, width: '100%' }}>
      <EmbedGate src="https://cal.com/" title="Cal.com" className="min-h-[600px]">
        <CalInlineEmbedLoaded calLink={calLink} />
      </EmbedGate>
    </div>
  );
}

function CalInlineEmbedLoaded({ calLink }: { calLink: string }) {
  const id = useRef('cal-' + Math.random().toString(36).slice(2)).current;

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = window as any;

    // Official Cal.com IIFE bootstrap — sets up the queue-based Cal before the script loads
    if (!win.Cal) {
      /* eslint-disable */
      (function(C: any, A: string, L: string) {
        const p = (a: any, ar: any) => { a.q.push(ar); };
        const d = C.document;
        C.Cal = C.Cal || function(this: any) {
          const cal = C.Cal; const ar = arguments;
          if (!cal.loaded) {
            cal.ns = {}; cal.q = cal.q || [];
            const s = d.createElement('script'); s.src = A; d.head.appendChild(s);
            cal.loaded = true;
          }
          if (ar[0] === L) {
            const api: any = function() { p(api, arguments); };
            const ns = ar[1]; api.q = api.q || [];
            if (typeof ns === 'string') {
              cal.ns[ns] = cal.ns[ns] || api;
              p(cal.ns[ns], ar); p(cal, ['-queue', ns]);
            } else { p(cal, ar); }
            return;
          }
          p(cal, ar);
        };
      })(window, siteConfig.cal.embedUrl, 'init');
      /* eslint-enable */
    }

    const Cal = win.Cal;
    Cal('init', id, { origin: siteConfig.cal.origin });
    Cal.ns[id]('inline', {
      elementOrSelector: `#${id}`,
      config: { layout: 'month_view' },
      calLink,
    });
    Cal.ns[id]('ui', { hideEventTypeDetails: false, layout: 'month_view' });
  }, [calLink, id]);

  return <div id={id} style={{ minHeight: 600, width: '100%' }} />;
}

export default function ServicePage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { language } = useLanguage();
  const textLang = useTextLang();
  const { enabled: languages } = useLanguages();
  const { t } = useTranslation('tjanstsida');
  const { t: tc } = useTranslation('common');
  const { taxProfile } = useTaxProfile();
  const taxLabel = taxName(taxProfile, language);
  const { formatPrice, showVat } = useCurrencyPrefs();
  const { paymentsAllowed } = useModules();
  const settings = useSiteSettings();

  // Booking form (free expression of interest)
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formMessage, setFormMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Customer type (private / company)
  const [customerType, setCustomerType] = useState<'private' | 'company'>('private');
  const [withdrawalAccepted, setWithdrawalAccepted] = useState(false);

  // Payment
  const [buying, setBuying] = useState(false);
  const [buyError, setBuyError] = useState('');

  // Coupon
  const [couponInput, setCouponInput] = useState(searchParams.get('code') ?? '');
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponResult, setCouponResult] = useState<CouponRefusal & {
    valid: boolean;
    discount_cents: number;
    final_price_cents: number;
    appliedCode: string;
  } | null>(null);

  const paymentResult = searchParams.get('payment'); // 'success' | 'cancelled'

  const { data: service, isLoading, isError } = useQuery({
    queryKey: ['public-service', slug],
    queryFn: async () => {
      const { data, error } = await withTranslations((column) => supabase
        .from('services')
        .select(`${SERVICE_COLUMNS}, ${SERVICE_COMPUTED_COLUMN}, service_categories(name, name_en${column})`)
        .eq('slug', slug)
        .eq('is_published', true)
        .single());
      if (error) throw error;
      return data as Service;
    },
    enabled: !!slug,
  });

  // Check whether the logged-in user has already bought the service + the latest customer_type
  const { data: purchaseInfo } = useQuery({
    queryKey: ['service-purchase', service?.id, user?.id],
    queryFn: async () => {
      if (!service || !user) return { count: 0, lastCustomerType: null as string | null };

      // Count paid purchases and invoice orders (an invoice gives access immediately).
      // invoiced is not in the generated types yet ⇒ widened status list.
      const { data: purchases } = await supabase
        .from('service_purchases')
        .select('id, payment_status')
        .eq('service_id', service.id)
        .eq('user_id', user.id)
        .in('payment_status', ['paid', 'invoiced'] as string[]);
      if (!purchases?.length) return { count: 0, lastCustomerType: null };
      // Invoice purchases are always company purchases and have no row in payments.
      if (purchases.some((p) => p.payment_status === 'invoiced')) {
        return { count: purchases.length, lastCustomerType: 'company' as string | null };
      }

      // Fetch customer_type from the latest payment
      const { data: payment } = await supabase
        .from('payments')
        .select('customer_type')
        .eq('service_id', service.id)
        .eq('user_id', user.id)
        .not('customer_type', 'is', null)
        // Only completed purchases ('completed' via the webhook, 'paid' for free purchases), not pending/cancelled.
        .in('status', ['completed', 'paid'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      return { count: purchases.length, lastCustomerType: payment?.customer_type ?? null };
    },
    enabled: !!service && !!user,
  });

  const purchaseCount = purchaseInfo?.count ?? 0;
  const hasPurchased = purchaseCount > 0;

  // The calendar links (free service: everyone, otherwise buyers). Right after a payment they are there as soon as
  // the purchase is confirmed, so ask again for a while.
  const [openedAt] = useState(() => Date.now());
  const { data: links, isLoading: linksLoading } = useQuery({
    queryKey: ['service-links', service?.id, user?.id, purchaseCount],
    queryFn: () => fetchMeetingLink('service', service!.id),
    enabled: !!service,
    refetchInterval: (query) => (paymentResult === 'success' && !query.state.data && Date.now() - openedAt < CONFIRM_TIMEOUT_MS ? CONFIRM_POLL_MS : false),
  });

  // Set customerType based on the latest purchase (without side effects in the query)
  const purchasedCustomerType = purchaseInfo?.lastCustomerType;
  useEffect(() => {
    if (purchasedCustomerType === 'company') {
      setCustomerType('company');
    }
  }, [purchasedCustomerType]);

  // Review form — state
  const queryClient = useQueryClient();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewDisplayName, setReviewDisplayName] = useState('');
  const [reviewDisplayTitle, setReviewDisplayTitle] = useState('');
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const [reviewSaveError, setReviewSaveError] = useState<string | null>(null);
  const [reviewLastStatus, setReviewLastStatus] = useState<'pending' | 'draft' | null>(null);

  // Existing review for the logged-in buyer
  const { data: existingReview } = useQuery({
    queryKey: ['my-service-review', service?.id, user?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from('reviews')
        .select('*')
        .eq('service_id', service!.id)
        .eq('user_id', user!.id)
        .maybeSingle();
      return data;
    },
    enabled: !!service && !!user && hasPurchased,
  });

  // Public, approved reviews
  const { data: publicReviews = [] } = useQuery({
    queryKey: ['service-reviews-public', service?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from('reviews')
        .select('id, display_name, display_title, rating, review_text, source, approved_at')
        .eq('service_id', service!.id)
        .eq('status', 'approved')
        .order('approved_at', { ascending: false });
      return data ?? [];
    },
    enabled: !!service,
  });

  // Save review
  const saveReview = useMutation({
    mutationFn: async (status: 'draft' | 'pending') => {
      setReviewSaveError(null);
      const payload = {
        user_id: user!.id,
        service_id: service!.id,
        display_name: reviewDisplayName.trim() || ANONYMOUS_DISPLAY_NAME,
        display_title: reviewDisplayTitle.trim() || null,
        rating: reviewRating || null,
        review_text: reviewText.trim(),
        status,
        submitted_at: status === 'pending' ? new Date().toISOString() : null,
      };
      const result = existingReview
        ? await supabase.from('reviews').update(payload).eq('id', existingReview.id)
        : await supabase.from('reviews').insert(payload);
      if (result.error) throw new Error(result.error.message);
    },
    onSuccess: async (_data, status) => {
      setReviewLastStatus(status);
      queryClient.invalidateQueries({ queryKey: ['my-service-review', service?.id, user?.id] });
      if (status === 'pending') {
        const { data: { session } } = await supabase.auth.getSession();
        fetch(`${siteConfig.supabase.url}/functions/v1/admin-notify`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session?.access_token ?? siteConfig.supabase.anonKey}`,
            'Content-Type': 'application/json',
            apikey: siteConfig.supabase.anonKey,
          },
          body: JSON.stringify({
            type: 'new_review',
            // Only the service id: admin-notify reads the submitted review itself.
            payload: { service_id: service!.id },
          }),
        }).catch(() => {});
      }
    },
    onError: (err: Error) => setReviewSaveError(err.message),
  });

  // Kupong-validering
  const validateCoupon = async (code: string) => {
    if (!service || !code.trim()) return;
    setCouponLoading(true);
    setCouponResult(null);
    const priceForValidation = activePrice ?? service.price_cents ?? 0;
    const { data, error } = await supabase.rpc('validate_coupon', {
      p_code:          code.trim(),
      p_service_id:    service.id,
      p_purchase_type: 'service',
      p_amount_cents:  priceForValidation,
      p_customer_type: customerType,
    });
    setCouponLoading(false);
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) {
      setCouponResult({ valid: false, discount_cents: 0, final_price_cents: priceForValidation, error_message: t('somethingWrong'), appliedCode: code.trim() });
      return;
    }
    setCouponResult({ ...row, appliedCode: code.trim().toUpperCase() });
  };

  // Only when the visitor applies it: a code from the address must not move the focus.
  const { formRef: couponRef, focusFirstError: focusCoupon } = useErrorFocus<HTMLDivElement>();
  const applyCoupon = () => validateCoupon(couponInput).then(focusCoupon);

  // Auto-validate the coupon if ?code= is in the URL and the service is loaded
  useEffect(() => {
    const urlCode = searchParams.get('code');
    if (urlCode && service) {
      validateCoupon(urlCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service?.id]);

  async function handleBuyService() {
    if (!service || !user) return;
    setBuying(true);
    setBuyError('');
    try {
      // Make sure the session is fresh before the edge function call
      const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
      if (refreshErr || !refreshData.session) {
        setBuyError(t('sessionExpired'));
        setBuying(false);
        return;
      }

      const fnRes = await fetch(
        `${siteConfig.supabase.url}/functions/v1/create-service-checkout-session`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${refreshData.session.access_token}`,
            'Content-Type': 'application/json',
            apikey: siteConfig.supabase.anonKey,
          },
          body: JSON.stringify({
            serviceId: service.id,
            customerType,
            ...consentBody({ isCompany: customerType === 'company', language }),
            couponCode: couponResult?.valid ? couponResult.appliedCode : undefined,
          }),
        },
      );
      const body = await fnRes.json().catch(() => ({}));
      if (!fnRes.ok) {
        setBuyError(isNotConfiguredError(body) ? t('common:integrationNotConfigured') : isPlatformCheckoutError(body) ? t('common:paymentsTemporarilyUnavailable') : (body?.error === 'amount_too_small' ? t('amountTooSmallError') : body?.error === 'consent_required' ? t('common:withdrawalConsent.required') : functionErrorText(t, body) ?? t('errorStatus', { status: fnRes.status, statusText: fnRes.statusText })));
        return;
      }
      // 100% discount → no Stripe, the purchase is already registered
      if (body.free) {
        navigate(`${route('services', language, service.slug)}?payment=success`);
        return;
      }
      if (!body.url) {
        setBuyError(t('noPaymentLink'));
        return;
      }
      window.location.href = body.url;
    } catch {
      setBuyError(t('somethingWrongRetry'));
    } finally {
      setBuying(false);
    }
  }

  async function handleBookingSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!service || !user) return;
    setSubmitting(true);
    await supabase.from('service_bookings').insert({
      service_id: service.id,
      user_id: user.id,
      name: formName,
      email: formEmail,
      message: formMessage,
    });
    // Send an admin notification about a new expression of interest
    supabase.functions.invoke('admin-notify', {
      body: {
        type: 'new_booking',
        // Only the service id: admin-notify reads the signup that was just saved itself.
        payload: { service_id: service.id },
      },
    }).catch(console.error);
    setSubmitted(true);
    setSubmitting(false);
  }

  if (isLoading) {
    return (
      <>
        <PageTitle title={t('common:loading')} />
        <Navbar />
        <main className="flex justify-center py-24">
          <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        </main>
      </>
    );
  }

  if (isError || !service) {
    navigate(route('services', language), { replace: true });
    return null;
  }

  const hasCompanyPricing = (service.price_company_cents != null) || !!service.has_company_calendar;
  // The company price is excl. tax; if missing, the net is computed from the private price.
  const isCompanyView = customerType === 'company';
  const activePrice = isCompanyView
    ? companyNetPriceCents(service.price_cents, service.price_company_cents, taxProfile)
    : service.price_cents;
  const priceBasis: PriceBasis | undefined = isCompanyView ? 'excl' : undefined;
  const isPaid = (service.price_cents ?? 0) > 0 || (service.price_company_cents ?? 0) > 0;

  // Language-aware display values (fall back to Swedish if English is missing)
  const displayTitle = localized(service, 'title', language);
  const displayDescription = localized(service, 'description', language);
  const displayBody = localized(service, 'body', language);

  // Purchase form (private/company toggle, coupon, buy button)
  function renderPurchaseForm() {
    const basePrice = activePrice ?? 0;
    const displayPrice = couponResult?.valid
      ? couponDisplayFinalCents(couponResult, isCompanyView, taxProfile, service.currency)
      : basePrice;

    return (
      <>
        {/* Private / Company toggle */}
        {hasCompanyPricing && (
          <div className="flex gap-2" role="group" aria-label={t('customerTypeLabel')}>
            <button
              type="button"
              aria-pressed={customerType === 'private'}
              onClick={() => { setCustomerType('private'); setCouponResult(null); }}
              className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${customerType === 'private' ? 'bg-foreground text-background' : 'border border-border text-muted-foreground hover:text-foreground'}`}
            >
              {customerType === 'private' && <Check className="inline w-3.5 h-3.5 mr-1" aria-hidden="true" />}
              {t('privateType')}
            </button>
            <button
              type="button"
              aria-pressed={customerType === 'company'}
              onClick={() => { setCustomerType('company'); setCouponResult(null); }}
              className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${customerType === 'company' ? 'bg-foreground text-background' : 'border border-border text-muted-foreground hover:text-foreground'}`}
            >
              {customerType === 'company' && <Check className="inline w-3.5 h-3.5 mr-1" aria-hidden="true" />}
              {t('companyOrganisation')}
            </button>
          </div>
        )}

        {/* Coupon field */}
        <div ref={couponRef} className="space-y-2">
          <Label htmlFor="service-coupon-code" className="text-sm">{t('couponCode')}</Label>
          <div className="flex gap-2">
            <Input
              id="service-coupon-code"
              value={couponInput}
              onChange={e => {
                setCouponInput(e.target.value.toUpperCase());
                if (couponResult) setCouponResult(null);
              }}
              placeholder={t('couponPlaceholder')}
              className="font-mono uppercase max-w-48"
              onKeyDown={e => { if (e.key === 'Enter') applyCoupon(); }}
              {...fieldErrorProps(couponResult?.valid === false, 'coupon-error')}
            />
            {couponResult?.valid ? (
              <Button
                variant="outline"
                size="sm"
                aria-label={t('removeCoupon')}
                onClick={() => { setCouponResult(null); setCouponInput(''); }}
              >
                <X className="w-4 h-4" />
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={!couponInput.trim() || couponLoading}
                onClick={applyCoupon}
              >
                {couponLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : t('apply')}
              </Button>
            )}
          </div>
          {couponResult && (
            <StatusMessage
              kind={couponResult.valid ? 'status' : 'error'}
              id="coupon-error"
              className={`flex items-center gap-2 text-sm ${couponResult.valid ? 'text-success' : ''}`}
            >
              {couponResult.valid ? (
                <>
                  <Tag className="w-4 h-4 shrink-0" />
                  <span>
                    {couponResult.appliedCode} — {formatPrice(couponResult.discount_cents, service.currency, language, priceBasis)} {t('discountSuffix')}
                  </span>
                </>
              ) : (
                <span>{couponRefusalText(t, couponResult, (cents) => formatPrice(cents, service.currency, language, priceBasis))}</span>
              )}
            </StatusMessage>
          )}
        </div>

        {/* Price + buy button */}
        <div className="space-y-3">
          {couponResult?.valid && (
            <CouponPrice
              originalCents={basePrice}
              coupon={couponResult}
              currency={service.currency}
              isCompany={isCompanyView}
            />
          )}
          {buyError && (
            <StatusMessage kind="error" className="text-sm">{buyError}</StatusMessage>
          )}
          {needsWithdrawalConsent({ isCompany: isCompanyView, isFree: false }) && (
            <WithdrawalConsent kind="service" checked={withdrawalAccepted} onChange={setWithdrawalAccepted} />
          )}
          <Button
            size="lg"
            onClick={handleBuyService}
            disabled={buying || consentBlocksPurchase({ isCompany: isCompanyView, isFree: false, accepted: withdrawalAccepted })}
          >
            {buying
              ? <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              : <ShoppingCart className="w-4 h-4 mr-2" />}
            {buying
              ? t('redirecting')
              : `${t('buyNow')} – ${displayPrice <= 0 && couponResult?.valid ? tc('free') : formatPrice(displayPrice, service.currency, language, priceBasis)}`}
          </Button>
          {isCompanyView && displayPrice > 0 && (
            <InvoiceOrderForm
              target={{ kind: 'service', serviceId: service.id }}
              netCents={displayPrice}
              currency={service.currency ?? 'SEK'}
              couponCode={couponResult?.valid ? couponResult.appliedCode : undefined}
              onOrdered={() => {
                queryClient.invalidateQueries({ queryKey: ['service-purchase'] });
                navigate(`${route('services', language, service.slug)}?payment=invoice`);
              }}
            />
          )}
          {isCompanyView && taxApplies(taxProfile) && !showVat && (
            <p className="text-xs text-muted-foreground">{t('priceExclVat', { tax: taxLabel })}</p>
          )}
        </div>
      </>
    );
  }

  // Render the Cal.com calendar — use purchasedCustomerType (from the db) for existing purchases
  // to avoid customerType state being rendered as 'private' first
  function renderCalendar() {
    const resolvedType = hasPurchased
      ? (purchasedCustomerType ?? customerType)
      : customerType;
    const calUrl = resolvedType === 'company' && links?.companyUrl
      ? links.companyUrl
      : links?.url;
    if (!calUrl) return null;
    const calLink = toCalLink(calUrl);
    return (
      <div className="mt-6">
        <p className="text-sm font-medium text-foreground mb-4">
          {t('chooseTimeSession')}
        </p>
        <CalInlineEmbed calLink={calLink} />
      </div>
    );
  }

  // Render the CTA based on service type and purchase status
  function renderCTA() {
    // ── Paid service ──────────────────────────────────────────────────────
    if (isPaid) {
      // Confirmation after a successful payment or already purchased
      if (paymentResult === 'success' || paymentResult === 'invoice' || hasPurchased) {
        // If "Allow multiple purchases" is on: always show the purchase form (also right after a purchase)
        const showPurchaseFormAgain = service.allow_multiple_purchases && hasPurchased && paymentsAllowed;

        return (
          <>
            <div className="bg-accent/5 border border-accent/20 rounded-xl p-8">
              <StatusMessage kind={paymentResult === 'success' || paymentResult === 'invoice' ? 'status' : 'text'}>
                <div className="flex items-center gap-3 text-accent mb-4">
                  <CheckCircle className="w-6 h-6 shrink-0" />
                  <h2 className="font-display text-xl font-semibold">
                    {paymentResult === 'invoice'
                      ? t('invoiceConfirmed')
                      : paymentResult === 'success'
                      ? t('paymentConfirmed')
                      : purchaseCount > 1
                        ? t('purchasedTimes', { count: purchaseCount })
                        : t('purchasedOnce')}
                  </h2>
                </div>
                <p className="text-muted-foreground mb-6">
                  {paymentResult === 'invoice'
                    ? t('invoiceThanks', { owner: settings.ownerName })
                    : paymentResult === 'success'
                    ? t('thanksPurchase', { owner: settings.ownerName })
                    : t('welcomeOwner', { owner: settings.ownerName })}
                </p>
              </StatusMessage>
              {renderCalendar()}
            </div>

            {/* Show the purchase form again if multiple purchases are allowed */}
            {showPurchaseFormAgain && user && (
              <div className="bg-card border border-border rounded-xl p-8 space-y-6 mt-6">
                <div>
                  <h2 className="font-display text-xl font-semibold text-foreground mb-2">
                    {t('purchaseAnotherSession')}
                  </h2>
                  <p className="text-muted-foreground text-sm">
                    {t('canPurchaseMore')}
                  </p>
                </div>
                {renderPurchaseForm()}
              </div>
            )}
          </>
        );
      }

      // Payments module off: the service is shown but not sold. Whoever bought it sees the confirmation above.
      if (!paymentsAllowed) {
        return (
          <div className="bg-card border border-border rounded-xl p-8">
            <ContactToBuy itemTitle={displayTitle} />
          </div>
        );
      }

      // Logged in, not purchased
      if (user) {
        return (
          <div className="bg-card border border-border rounded-xl p-8 space-y-6">
            <div>
              <h2 className="font-display text-xl font-semibold text-foreground mb-2">
                {t('purchaseThisService')}
              </h2>
              <p className="text-muted-foreground">
                {t('securePayment')}
              </p>
            </div>
            {renderPurchaseForm()}
          </div>
        );
      }

      // Not logged in
      return (
        <div className="bg-card border border-border rounded-xl p-8 text-center">
          <p className="text-lg font-semibold text-foreground mb-2">
            {formatPrice(service.price_cents!, service.currency, language)}
          </p>
          <p className="text-muted-foreground mb-6">
            {t('logInToBuy')}
          </p>
          <div className="flex items-center justify-center gap-3">
            <Button asChild>
              <Link to="/login">{t('logInAndBuy')}</Link>
            </Button>
            <Button asChild variant="outline">
              <a href={`mailto:${siteConfig.contactEmail}`}>{t('questionsContact')}</a>
            </Button>
          </div>
        </div>
      );
    }

    // ── Free service with booking link ──────────────────────────────────────
    // Not the interest form until we know that there is no calendar.
    if (linksLoading) return null;
    if (links?.url) {
      const calLink = toCalLink(links.url);
      return (
        <div className="rounded-xl overflow-hidden border border-border">
          <div className="bg-accent/5 px-8 py-5 border-b border-border">
            <h2 className="font-display text-xl font-semibold text-foreground">
              {t('pickATime')}
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              {t('bookBelow')}
            </p>
          </div>
          <CalInlineEmbed calLink={calLink} />
        </div>
      );
    }

    // ── Expression of interest (logged in) ──────────────────────────────────────────
    if (user) {
      return (
        <div className="bg-card border border-border rounded-xl p-8">
          <h2 className="font-display text-xl font-semibold text-foreground mb-6">
            {t('expressInterest')}
          </h2>
          {submitted ? (
            <StatusMessage kind="status" className="flex items-center gap-3 text-accent">
              <CheckCircle className="w-5 h-5" />
              <p>{t('interestThanks')}</p>
            </StatusMessage>
          ) : (
            <form onSubmit={handleBookingSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label htmlFor="service-name-label">{t('nameLabel')}</Label>
                  <Input
                    id="service-name-label"
                    autoComplete="name"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    required
                    placeholder={t('yourName')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="service-email-label">{t('emailLabel')}</Label>
                  <Input
                    id="service-email-label"
                    autoComplete="email"
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    required
                    placeholder={t('emailPlaceholder')}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="service-message-optional">{t('messageOptional')}</Label>
                <Textarea
                  id="service-message-optional"
                  value={formMessage}
                  onChange={(e) => setFormMessage(e.target.value)}
                  rows={3}
                  placeholder={t('messagePlaceholder')}
                />
              </div>
              <Button type="submit" disabled={submitting}>
                {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('submitInterest')}
              </Button>
            </form>
          )}
        </div>
      );
    }

    // ── Not logged in, free ─────────────────────────────────────────────────
    return (
      <div className="bg-card border border-border rounded-xl p-8 text-center">
        <p className="text-muted-foreground mb-4">
          {t('logInForInterest')}
        </p>
        <div className="flex items-center justify-center gap-3">
          <Button asChild variant="outline">
            <Link to="/login">{t('logIn')}</Link>
          </Button>
          <Button asChild>
            <a href={`mailto:${siteConfig.contactEmail}`}>{t('contactMe')}</a>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <Helmet>
        <title>{`${displayTitle} — ${settings.ownerName}`}</title>
        <meta
          name="description"
          content={displayDescription ?? t('metaDescriptionFallback', { title: displayTitle, owner: settings.ownerName })}
        />
        {/* Without ?code= and ?payment=. */}
        <link rel="canonical" href={`${settings.siteUrl}${route('services', shownLanguage(service, language, languages), service.slug)}`} />
      </Helmet>

      <Navbar />

      <main className="container mx-auto px-4 py-12 max-w-reading">
        <Link
          to={route('services', language)}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-8"
        >
          <ArrowLeft className="w-4 h-4" />
          {t('allServices')}
        </Link>

        {service.cover_image_url && (
          <img
            src={service.cover_image_url}
            alt={displayTitle}
            lang={textLang.ofText(service, 'title')}
            className="w-full h-64 object-cover rounded-xl mb-8"
          />
        )}

        <div className="flex items-start gap-3 mb-6 flex-wrap">
          <Badge lang={service.service_categories ? textLang.ofText(service.service_categories, 'name') : undefined} variant="secondary">
            {service.service_categories
            ? localized(service.service_categories, 'name', language)
            : (service.service_type === 'coaching' ? t('typeCoaching') : service.service_type === 'workshop' ? t('typeWorkshop') : service.service_type === 'package' ? t('packageBadge') : t('serviceBadge'))}
          </Badge>
          {service.duration_minutes && (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Clock className="w-4 h-4" />
              {service.duration_minutes} {t('minutes')}
            </span>
          )}
          {service.max_participants && (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Users className="w-4 h-4" />
              {t('maxLabel')} {service.max_participants} {t('participantsLabel')}
            </span>
          )}
        </div>

        <h1 lang={textLang.ofText(service, 'title')} className="font-display text-4xl font-bold text-foreground mb-4">{displayTitle}</h1>

        {displayDescription && !displayBody && (
          <p lang={textLang.ofText(service, 'description')} className="text-lg text-muted-foreground mb-8">{displayDescription}</p>
        )}

        {isPaid && paymentsAllowed && (
          <p className="text-2xl font-semibold text-foreground mb-8">
            {activePrice != null ? formatPrice(activePrice, service.currency, language, priceBasis) : null}
            {/* With "show excl. VAT" formatPrice adds the suffix "excl. …" itself. */}
            {activePrice != null && taxApplies(taxProfile) && showVat && (
              <span className="text-sm font-normal text-muted-foreground ml-2">
                {t('inclVat', { tax: taxLabel })}
              </span>
            )}
          </p>
        )}

        {displayBody && (
          <div
            lang={textLang.ofText(service, 'body')}
            className="prose dark:prose-invert max-w-none mb-12 text-foreground prose-headings:font-display prose-headings:text-foreground prose-a:text-foreground prose-a:decoration-accent"
            dangerouslySetInnerHTML={{ __html: renderSafeHtml(displayBody) }}
          />
        )}

        {service.video_embed_url && (
          <div className="mb-12 aspect-video rounded-xl overflow-hidden border border-border">
            <EmbedGate src={toIframeSrc(service.video_embed_url)} title={service.title}>
              <iframe
                src={toIframeSrc(service.video_embed_url) ?? undefined}
                title={service.title}
                className="w-full h-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </EmbedGate>
          </div>
        )}

        {renderCTA()}

        {/* ── Review form (for buyers) ──────────────────────────────────── */}
        {hasPurchased && (
          <div className="mt-10">
            {existingReview && existingReview.status !== 'draft' ? (
              <div className="bg-card border border-border rounded-xl p-5 card-shadow">
                <p className="text-sm font-medium text-foreground mb-1 flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-accent" />
                  {t('yourReviewTitle')}
                </p>
                <StatusMessage kind={saveReview.isSuccess ? 'status' : 'text'} className="text-sm text-muted-foreground">
                  {existingReview.status === 'pending'
                    ? t('reviewAwaiting')
                    : existingReview.status === 'approved'
                    ? t('reviewPublished')
                    : t('reviewHidden')}
                </StatusMessage>
                {existingReview.status === 'approved' && (
                  <p className="text-xs text-success mt-1">{t('reviewThanks')}</p>
                )}
              </div>
            ) : !reviewOpen ? (
              <div className="bg-card border border-border rounded-xl p-5 card-shadow">
                <p className="text-sm font-medium text-foreground mb-2">{t('leaveAReview')}</p>
                <p className="text-xs text-muted-foreground mb-3">{t('reviewShare')}</p>
                <Button size="sm" variant="outline" onClick={() => {
                  if (existingReview) {
                    setReviewDisplayName(existingReview.display_name ?? '');
                    setReviewDisplayTitle(existingReview.display_title ?? '');
                    setReviewRating(existingReview.rating ?? 0);
                    setReviewText(existingReview.review_text ?? '');
                  }
                  setReviewOpen(true);
                }}>
                  <Star className="w-3.5 h-3.5 mr-1.5" />
                  {existingReview ? t('editReview') : t('writeAReview')}
                </Button>
              </div>
            ) : (
              <div className="bg-card border border-border rounded-xl p-5 card-shadow space-y-4">
                <p className="text-sm font-semibold text-foreground">{t('yourReviewTitle')}</p>
                <StarRatingInput value={reviewRating} onChange={setReviewRating} />
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="service-display-name" className="text-xs">{t('displayName')}</Label>
                    <Input id="service-display-name" value={reviewDisplayName} onChange={e => setReviewDisplayName(e.target.value)} className="h-8 text-sm" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="service-title-optional" className="text-xs">{t('titleOptional')}</Label>
                    <Input id="service-title-optional" value={reviewDisplayTitle} onChange={e => setReviewDisplayTitle(e.target.value)} placeholder={t('titlePlaceholder')} className="h-8 text-sm" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="service-review-label" className="text-xs">{t('reviewLabel')}</Label>
                  <Textarea
                    id="service-review-label"
                    value={reviewText}
                    onChange={e => setReviewText(e.target.value)}
                    placeholder={t('reviewPlaceholder')}
                    rows={4}
                    maxLength={1000}
                    className="text-sm resize-none"
                  />
                  <p className="text-xs text-muted-foreground text-right">{reviewText.length}/1000</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" disabled={!reviewText.trim() || saveReview.isPending} onClick={() => saveReview.mutate('pending')}>
                    {saveReview.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1.5" />}
                    {t('submit')}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!reviewText.trim() || saveReview.isPending} onClick={() => saveReview.mutate('draft')}>
                    {t('saveDraft')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setReviewOpen(false)}>{t('cancel')}</Button>
                </div>
                {saveReview.isSuccess && reviewLastStatus === 'pending' && <StatusMessage kind="status" className="text-xs text-success">{t('reviewSubmitted')}</StatusMessage>}
                {saveReview.isSuccess && reviewLastStatus === 'draft' && <StatusMessage kind="status" className="text-xs text-muted-foreground">{t('draftSaved')}</StatusMessage>}
                {reviewSaveError && <StatusMessage kind="error" className="text-xs">{reviewSaveError}</StatusMessage>}
              </div>
            )}
          </div>
        )}

        {/* ── Public reviews ────────────────────────────────────────────────── */}
        {publicReviews.length > 0 && (
          <div className="mt-12">
            <h2 className="font-display text-2xl font-bold text-foreground mb-6">
              {t('reviews')}
              {publicReviews.length > 0 && (
                <span className="ml-3 text-base font-normal text-muted-foreground">
                  {(publicReviews.reduce((sum, r) => sum + (r.rating ?? 0), 0) / publicReviews.filter(r => r.rating).length).toFixed(1)} / 5
                  {' '}({publicReviews.length})
                </span>
              )}
            </h2>
            <div className="space-y-4">
              {publicReviews.map(r => (
                <div key={r.id} className="bg-card border border-border rounded-xl p-5">
                  <div className="flex items-center gap-2 mb-2">
                    <StarRating value={r.rating} />
                    <span className="font-medium text-sm text-foreground">{r.display_name}</span>
                    {r.display_title && <span className="text-xs text-muted-foreground">{r.display_title}</span>}
                  </div>
                  <p className="text-sm text-foreground whitespace-pre-wrap">{r.review_text}</p>
                  {r.source && r.source !== 'platform' && (
                    <p className="text-xs text-muted-foreground mt-2 italic">
                      {t('publishedWithPermission')}
                      {({
                        'e-post':   ` ${t('sourceEmail')}`,
                        'linkedin': ` ${t('sourceLinkedin')}`,
                        'muntligt': ` ${t('sourceVerbal')}`,
                        'annan':    '',
                      } as Record<string, string>)[r.source] ?? ''}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      <Footer />
    </>
  );
}
