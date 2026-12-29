import { useState, useEffect, useMemo } from 'react';
import { EmbedGate } from '@/components/EmbedGate';
import { StarRating } from '@/components/StarRating';
import { PoweredBy } from '@/components/PoweredBy';
import { Helmet } from 'react-helmet-async';
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isNotConfiguredError } from '@/lib/integrations';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { useAddressLanguage } from '@/hooks/useAddressLanguage';
import { contactHref } from '@/lib/contactHref';
import { localeFor } from '@/lib/formatDate';
import { fetchCohortSeats, isCohortFullError, seatStatus } from '@/lib/cohortSeats';
import { cohortDisplayName, cohortStartDate } from '@/lib/cohorts';
import { useCurrencyPrefs } from '@/hooks/useCurrencyPrefs';
import { Navbar } from '@/components/Navbar';
import { CourseInstructors } from '@/components/instructors/CourseInstructors';
import { CourseStaffBar } from '@/components/CourseStaffBar';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Input } from '@/components/ui/input';
import { BookOpen, Clock, CheckCircle, Lock, Play, FileText, ExternalLink, ArrowLeft, Loader2, Users, Star, Tag, X, AlertCircle, Check } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { siteConfig } from '@/config/site';
import { couponRefusalText, functionErrorText, type CouponRefusal } from '@/lib/functionError';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { safeHttpUrl } from '@/lib/videoEmbed';
import { fetchCourseOutline } from '@/lib/courseOutline';
import { COURSE_COLUMNS } from '@/lib/publicColumns';
import { toEmbedUrl } from '@/lib/videoEmbed';
import { useModules } from '@/hooks/useModules';
import { ContactToBuy } from '@/components/ContactToBuy';
import { WithdrawalConsent } from '@/components/WithdrawalConsent';
import { consentBlocksPurchase, consentBody, needsWithdrawalConsent } from '@/lib/withdrawalConsent';
import { ACTIVE_ENROLLMENT_STATUSES } from '@/lib/enrollmentStatus';
import { InvoiceOrderForm } from '@/components/InvoiceOrderForm';
import { coursePagePrice } from '@/lib/invoiceOrder';
import { CouponPrice } from '@/components/CouponPrice';
import { StatusMessage } from '@/components/StatusMessage';
import { fieldErrorProps, useErrorFocus } from '@/hooks/useErrorFocus';
import { isInvoicePendingError, isPlatformCheckoutError } from '@/lib/checkoutErrors';
import { useTaxProfile } from '@/hooks/useTaxProfile';
import { taxApplies, taxName, type PriceBasis } from '@/lib/taxProfile';
import { couponDisplayFinalCents } from '@/lib/couponPrice';
import { useTextLang } from '@/hooks/useTextLang';

const REVIEW_SOURCE_KEYS: Record<string, string> = {
  'e-post': 'reviewSourceEmail',
  linkedin: 'reviewSourceLinkedin',
  muntligt: 'reviewSourceVerbal',
};

/** Shows which purchase choice is selected without relying on colour. Keeps its space when it is not. */
function SelectedMark({ selected }: { selected: boolean }) {
  return <Check aria-hidden="true" className={`w-4 h-4 flex-shrink-0 text-accent ${selected ? '' : 'invisible'}`} />;
}

export default function CoursePage() {
  const { slug } = useParams();
  const { user, canManageCourses } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useTranslation('kurssida');
  const { t: tc } = useTranslation('common');
  const { language } = useLanguage();
  const addressLanguage = useAddressLanguage();
  const textLang = useTextLang();
  const { siteUrl } = useSiteSettings();
  // Self-paced has no start date: show instead that you can start right away.
  const cohortStartText = (c: { start_date: string | null; self_paced: boolean }) => {
    const start = cohortStartDate(c);
    return start
      ? `${t('cohortStarts')} ${new Date(start).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'long', year: 'numeric' })}`
      : t('selfPacedHint');
  };
  const { formatPrice, showVat } = useCurrencyPrefs();
  const { taxProfile } = useTaxProfile();
  const { paymentsAllowed } = useModules();
  // Company purchase: companies can choose invoice. Card purchases go as before at the regular price.
  const [customerType, setCustomerType] = useState<'private' | 'company'>('private');
  const [invoiceDone, setInvoiceDone] = useState(false);

  const [selectedCohortId, setSelectedCohortId] = useState<string | null>(null);
  const [purchaseType, setPurchaseType] = useState<'course' | 'bundle'>('course');
  const [searchParams] = useSearchParams();
  const paymentStatus = searchParams.get('payment'); // 'cancelled' when Stripe redirect back

  // ── Kupong-state ─────────────────────────────────────────────────────────────
  const [couponInput, setCouponInput] = useState(searchParams.get('code') ?? '');
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponResult, setCouponResult] = useState<CouponRefusal & {
    valid: boolean;
    discount_cents: number;
    final_price_cents: number;
    appliedCode: string;
  } | null>(null);

  const { data: course, isLoading } = useQuery({
    // Course staff (admins and instructors) may preview unpublished courses; RLS decides which.
    queryKey: ['course', slug, canManageCourses ? 'staff' : 'public'],
    queryFn: async () => {
      let courseQuery = supabase
        .from('courses')
        .select(COURSE_COLUMNS)
        .eq('slug', slug!);
      if (!canManageCourses) courseQuery = courseQuery.eq('is_published', true);
      const { data, error } = await courseQuery.single();
      if (error) throw error;

      const { data: modules } = await supabase
        .from('modules')
        .select('id, title, position')
        .eq('course_id', data.id)
        .order('position');

      const outline = await fetchCourseOutline(data.id, { direct: !data.is_published });
      const modulesWithLessons = (modules ?? []).map(mod => ({
        ...mod,
        lessons: outline.filter(l => l.module_id === mod.id),
      }));

      const { data: resources } = await supabase
        .from('course_resources')
        .select('*')
        .eq('course_id', data.id)
        .order('position');

      return { ...data, modules: modulesWithLessons, resources: resources ?? [] };
    },
  });

  const { data: isEnrolled } = useQuery({
    queryKey: ['enrollment', slug, user?.id],
    enabled: !!user && !!course,
    queryFn: async () => {
      const { data } = await supabase
        .from('enrollments')
        .select('id')
        .eq('user_id', user!.id)
        .eq('course_id', course!.id)
        .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES])
        .maybeSingle();
      return !!data;
    },
  });

  // Fetch open course cohorts
  const { data: cohorts = [] } = useQuery({
    queryKey: ['course-cohorts', course?.id],
    enabled: !!course && !isEnrolled,
    queryFn: async () => {
      const { data: cohortRows } = await supabase
        .from('cohorts')
        .select('id, name, start_date, self_paced, max_participants')
        .eq('course_id', course!.id)
        .eq('enrollment_open', true)
        .order('start_date');
      if (!cohortRows?.length) return [];

      // Seat counts via RPC (RLS hides others' enrolments)
      const seats = await fetchCohortSeats(course!.id);

      return cohortRows.map(c => {
        const taken = seats[c.id]?.taken ?? 0;
        const { isFull, spotsLeft } = seatStatus(c.max_participants, taken);
        return { ...c, enrolled_count: taken, is_full: isFull, spots_left: spotsLeft };
      });
    },
  });

  // Fetch approved reviews for the course
  const { data: reviews = [] } = useQuery({
    queryKey: ['course-reviews-public', course?.id],
    enabled: !!course,
    queryFn: async () => {
      const { data } = await supabase
        .from('reviews')
        .select('id, rating, review_text, display_name, display_title, source')
        .eq('course_id', course!.id)
        .eq('status', 'approved')
        .not('review_text', 'is', null);
      return data ?? [];
    },
  });

  // Compute the average rating and pick reviews to show — MUST come before early returns (Rules of Hooks)
  const reviewsWithRating = reviews.filter(r => r.rating != null);
  const avgRating = reviewsWithRating.length > 0
    ? reviewsWithRating.reduce((s, r) => s + (r.rating ?? 0), 0) / reviewsWithRating.length
    : null;

  const displayReviews = useMemo(() => {
    const withText = reviews.filter(r => r.review_text && r.review_text.trim().length > 30);
    const topPool = withText.filter(r => (r.rating ?? 0) >= 4);
    const pool = topPool.length >= 2 ? topPool : withText;
    return [...pool].sort(() => Math.random() - 0.5).slice(0, 3);
  }, [reviews]);

  // Price per purchase type: the private price as it stands, or the company's net price (excl. tax) in the company view.
  const isCompanyView = customerType === 'company';
  const couponShownFinal = couponResult?.valid
    ? couponDisplayFinalCents(couponResult, isCompanyView, taxProfile, course?.currency)
    : 0;
  const priceBasis: PriceBasis | undefined = isCompanyView ? 'excl' : undefined;
  const companyPriceCents = (course as { price_company_cents?: number | null } | undefined)?.price_company_cents ?? null;
  const unitPrice = (type: 'course' | 'bundle'): number => {
    if (!course) return 0;
    return coursePagePrice({ ...course, price_company_cents: companyPriceCents }, type, isCompanyView, taxProfile).cents;
  };

  // Auto-select if there is only one open cohort
  useEffect(() => {
    if (cohorts.length === 1 && !cohorts[0].is_full) {
      setSelectedCohortId(cohorts[0].id);
    }
  }, [cohorts]);

  // ── Kupong-validering ────────────────────────────────────────────────────────
  const validateCoupon = async (code: string) => {
    if (!course || !code.trim()) return;
    setCouponLoading(true);
    setCouponResult(null);
    const priceCents = unitPrice(purchaseType);
    const { data, error } = await supabase.rpc('validate_coupon', {
      p_code:          code.trim(),
      p_course_id:     course.id,
      p_purchase_type: purchaseType,
      p_amount_cents:  priceCents,
      p_customer_type: isCompanyView ? 'company' : 'private',
    });
    setCouponLoading(false);
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) {
      setCouponResult({ valid: false, discount_cents: 0, final_price_cents: priceCents, error_message: t('genericError'), appliedCode: code.trim() });
      return;
    }
    setCouponResult({ ...row, appliedCode: code.trim().toUpperCase() });
  };

  // Only when the visitor applies it: a code from the address must not move the focus.
  const { formRef: couponRef, focusFirstError: focusCoupon } = useErrorFocus<HTMLDivElement>();
  const applyCoupon = () => validateCoupon(couponInput).then(focusCoupon);

  // Auto-validate the coupon if ?code= is in the URL and the course is loaded
  useEffect(() => {
    const urlCode = searchParams.get('code');
    if (urlCode && course && !course.is_free) {
      validateCoupon(urlCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course?.id]);

  // Clear the coupon result if the purchase type changes (the price may differ)
  useEffect(() => {
    if (couponResult) setCouponResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchaseType, customerType]);

  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [withdrawalAccepted, setWithdrawalAccepted] = useState(false);
  // The consent text depends on the purchase type: a new text needs a new tick.
  useEffect(() => { setWithdrawalAccepted(false); }, [purchaseType]);
  const [invoicePending, setInvoicePending] = useState(false);

  const enrollMutation = useMutation({
    onError: (err: Error) => {
      setInvoicePending(err.name === 'InvoicePendingError');
      setEnrollError(err.message ?? t('paymentSessionError'));
    },
    mutationFn: async ({ cohortId, type }: { cohortId: string; type: 'course' | 'bundle' }) => {
      setEnrollError(null);
      if (course!.is_free) {
        // Free course: direct enrolment
        const { error } = await supabase
          .from('enrollments')
          .insert({ user_id: user!.id, course_id: course!.id, cohort_id: cohortId });
        if (error) throw isCohortFullError(error) ? new Error(t('cohortFullError')) : error;
        return { flow: 'free' as const, cohortId };
      } else {
        // Paid course: create a Stripe Checkout session
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch(
          `${siteConfig.supabase.url}/functions/v1/create-checkout-session`,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${session!.access_token}`,
              'Content-Type': 'application/json',
              'apikey': siteConfig.supabase.anonKey,
            },
            body: JSON.stringify({
              courseId:    course!.id,
              cohortId,
              purchaseType: type,
              customerType: isCompanyView ? 'company' : 'private',
              ...consentBody({ isCompany: isCompanyView, language }),
              ...(couponResult?.valid ? { couponCode: couponResult.appliedCode } : {}),
            }),
          }
        );
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (isInvoicePendingError(err)) {
            const pending = new Error(t('invoicePendingError'));
            pending.name = 'InvoicePendingError';
            throw pending;
          }
          throw new Error(isNotConfiguredError(err) ? t('common:integrationNotConfigured') : isPlatformCheckoutError(err) ? t('common:paymentsTemporarilyUnavailable') : err.error === 'cohort_full' ? t('cohortFullError') : err.error === 'amount_too_small' ? t('amountTooSmallError') : err.error === 'consent_required' ? t('common:withdrawalConsent.required') : (functionErrorText(t, err) ?? t('paymentSessionError')));
        }
        const body = await res.json();
        if (!body.url) throw new Error(body.error ?? t('noPaymentUrl'));
        return { flow: 'paid' as const, url: body.url as string };
      }
    },
    onSuccess: async (result) => {
      if (result.flow === 'free') {
        queryClient.invalidateQueries({ queryKey: ['enrollment'] });
        // Welcome email for a free course
        supabase.functions.invoke('send-welcome-email', {
          body: { courseId: course!.id, cohortId: result.cohortId },
        }).catch(err => console.warn('Welcome email:', err));
        navigate(`/app/kurs/${course!.slug}`);
      } else {
        // Paid course: redirect to Stripe Checkout
        window.location.href = result.url;
      }
    },
  });

  const handleEnroll = () => {
    if (!user) { navigate(route('signup', language)); return; }
    if (!selectedCohortId) return;
    enrollMutation.mutate({ cohortId: selectedCohortId, type: purchaseType });
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Helmet><title>{`${t('loading')} | ${siteConfig.owner.name}`}</title></Helmet>
        <Navbar />
        <main className="flex justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-muted-foreground" /></main>
      </div>
    );
  }

  if (!course) {
    return (
      <div className="min-h-screen bg-background">
        <Helmet><title>{`${t('courseNotFoundTitle')} | ${siteConfig.owner.name}`}</title></Helmet>
        <Navbar />
        <main className="container mx-auto px-4 py-16 text-center text-muted-foreground">{t('courseNotFound')}</main>
        <PoweredBy className="container mx-auto px-4 py-8 text-center" />
      </div>
    );
  }

  const totalLessons = course.modules.reduce((acc, m) => acc + m.lessons.length, 0);
  const trailerUrl = course.trailer_url ?? null;
  const videoEmbed = toEmbedUrl(trailerUrl);
  const courseLang = textLang.of(course.language);

  const canonicalUrl = `${siteUrl}${route('courses', addressLanguage(course.language), course.slug)}`;
  const ogImage = course.cover_image_url || siteConfig.ogImageUrl || `${siteUrl}/og-default.png`;
  // Description: aim for 110–160 characters for optimal display
  const rawDesc = course.description ?? '';
  const ogDescription = rawDesc.length >= 110 ? rawDesc.slice(0, 157) + '...' : rawDesc;
  const ogTitle = `${course.title} | ${siteConfig.owner.name}`;

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{ogTitle}</title>
        <meta name="description" content={ogDescription} />
        <link rel="canonical" href={canonicalUrl} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content={siteConfig.owner.name} />
        <meta property="og:title" content={ogTitle} />
        <meta property="og:description" content={ogDescription} />
        <meta property="og:image" content={ogImage} />
        <meta property="og:url" content={canonicalUrl} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={ogTitle} />
        <meta name="twitter:description" content={ogDescription} />
        <meta name="twitter:image" content={ogImage} />
      </Helmet>
      <Navbar />
      {canManageCourses && <CourseStaffBar slug={course.slug} published={course.is_published} />}
      <main>

      <div className="bg-card border-b border-border">
        <div className="container mx-auto px-4 py-8 md:py-12">
          <Link to={route('courses', language)} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-6 transition-colors">
            <ArrowLeft className="w-4 h-4" />
            {t('backToCourses')}
          </Link>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
            <div>
              <div className="flex items-center gap-3 mb-4 flex-wrap">
                {course.is_free ? (
                  <Badge className="bg-accent/10 text-accent border-0">{t('common:free')}</Badge>
                ) : paymentsAllowed && (
                  <Badge variant="secondary">
                    <Lock className="w-3 h-3 mr-1" />
                    {formatPrice(unitPrice('course'), course.currency, language, priceBasis)}
                  </Badge>
                )}
                {avgRating !== null && (
                  <span className="flex items-center gap-1 text-sm text-muted-foreground">
                    <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                    <span className="font-medium text-foreground">{avgRating.toFixed(1)}</span>
                    <span>({t('reviewsCount', { count: reviewsWithRating.length })})</span>
                  </span>
                )}
              </div>

              <h1 lang={courseLang} className="font-display text-3xl md:text-4xl font-bold text-foreground mb-4 leading-tight">
                {course.title}
              </h1>
              <p lang={courseLang} className="text-muted-foreground text-lg mb-6 leading-relaxed">{course.description}</p>
              <CourseInstructors courseId={course.id} />

              <div className="flex items-center gap-4 text-sm text-muted-foreground mb-8">
                <span className="flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4" />
                  {course.modules.length} {t('modules')}
                </span>
                <span className="flex items-center gap-1.5">
                  <Clock className="w-4 h-4" />
                  {totalLessons} {t('lessons')}
                </span>
              </div>

              {isEnrolled ? (
                <div className="space-y-3">
                  {invoiceDone && (
                    <StatusMessage kind="status" className="bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-sm rounded-lg px-4 py-3">
                      {t('invoiceOrdered')}
                    </StatusMessage>
                  )}
                  <Button size="lg" asChild>
                    <Link to={`/app/kurs/${course.slug}`}>
                      {t('continueCourse')}
                      <Play className="w-4 h-4 ml-2" />
                    </Link>
                  </Button>
                </div>
              ) : !course.is_free && !paymentsAllowed ? (
                // Payments module off: the course is shown but not sold. Enrolled users keep access above.
                <ContactToBuy itemTitle={course.title} />
              ) : cohorts.length === 0 ? (
                <p className="text-sm text-muted-foreground py-2">{t('noOpenCohorts')}</p>
              ) : (
                <div className="space-y-4">
                  {/* Payment cancelled */}
                  {paymentStatus === 'cancelled' && (
                    <StatusMessage kind="status" className="bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-sm rounded-lg px-4 py-3">
                      {t('paymentCancelled')}
                    </StatusMessage>
                  )}

                  {/* Private person or company: companies can order against invoice */}
                  {!course.is_free && (
                    <div className="flex flex-wrap gap-2" role="group" aria-label={t('customerTypeLabel')}>
                      {(['private', 'company'] as const).map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-pressed={customerType === c}
                          onClick={() => setCustomerType(c)}
                          className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${customerType === c ? 'bg-foreground text-background' : 'border border-border text-muted-foreground hover:text-foreground'}`}
                        >
                          {customerType === c && <Check className="inline w-3.5 h-3.5 mr-1" aria-hidden="true" />}
                          {t(c === 'private' ? 'customerPrivate' : 'customerCompany')}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Purchase option picker – course or course + coaching */}
                  {!course.is_free && course.coaching_price_cents > 0 && (
                    <div className="space-y-2" role="group" aria-labelledby="purchase-type-label">
                      <p id="purchase-type-label" className="text-sm font-medium text-foreground">{t('choosePurchaseType')}</p>
                      <button
                        type="button"
                        aria-pressed={purchaseType === 'course'}
                        onClick={() => setPurchaseType('course')}
                        className={`w-full text-left px-4 py-3 rounded-lg border transition-colors ${
                          purchaseType === 'course'
                            ? 'border-accent bg-accent/10'
                            : 'border-border hover:border-accent/50 bg-card'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <SelectedMark selected={purchaseType === 'course'} />
                          <p className="font-medium text-sm text-foreground">{t('courseOnly')}</p>
                          <div className="text-right ml-auto">
                            {couponResult?.valid && purchaseType === 'course' && (
                              <p className="text-xs text-muted-foreground line-through">
                                {formatPrice(unitPrice('course'), course.currency, language, priceBasis)}
                              </p>
                            )}
                            <p className="text-sm font-semibold text-foreground">
                              {couponResult?.valid && purchaseType === 'course'
                                ? (couponShownFinal === 0 ? tc('free') : formatPrice(couponShownFinal, course.currency, language, priceBasis))
                                : formatPrice(unitPrice('course'), course.currency, language, priceBasis)}
                            </p>
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-pressed={purchaseType === 'bundle'}
                        onClick={() => setPurchaseType('bundle')}
                        className={`w-full text-left px-4 py-3 rounded-lg border transition-colors ${
                          purchaseType === 'bundle'
                            ? 'border-accent bg-accent/10'
                            : 'border-border hover:border-accent/50 bg-card'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <SelectedMark selected={purchaseType === 'bundle'} />
                          <div>
                            <p className="font-medium text-sm text-foreground">{t('withCoaching')}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{t('coachingDesc')}</p>
                          </div>
                          <div className="text-right flex-shrink-0 ml-auto">
                            {couponResult?.valid && purchaseType === 'bundle' && (
                              <p className="text-xs text-muted-foreground line-through">
                                {formatPrice(unitPrice('bundle'), course.currency, language, priceBasis)}
                              </p>
                            )}
                            <p className="text-sm font-semibold text-foreground">
                              {couponResult?.valid && purchaseType === 'bundle'
                                ? (couponShownFinal === 0 ? tc('free') : formatPrice(couponShownFinal, course.currency, language, priceBasis))
                                : formatPrice(unitPrice('bundle'), course.currency, language, priceBasis)}
                            </p>
                          </div>
                        </div>
                      </button>
                    </div>
                  )}

                  {/* Coupon code field – only shown for paid courses */}
                  {!course.is_free && (
                    <div ref={couponRef} className="space-y-1.5">
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Tag className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                          <Input
                            aria-label={t('couponPlaceholder')}
                            value={couponInput}
                            onChange={e => {
                              setCouponInput(e.target.value.toUpperCase());
                              if (couponResult) setCouponResult(null);
                            }}
                            onKeyDown={e => { if (e.key === 'Enter') applyCoupon(); }}
                            placeholder={t('couponPlaceholder')}
                            className="pl-8 h-9 text-sm uppercase placeholder:normal-case"
                            {...fieldErrorProps(couponResult?.valid === false, 'coupon-error')}
                          />
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-9 px-3 text-xs"
                          onClick={applyCoupon}
                          disabled={couponLoading || !couponInput.trim()}
                        >
                          {couponLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : t('applyCoupon')}
                        </Button>
                        {couponResult?.valid && (
                          <Button
                            aria-label={t('removeCoupon')}
                            size="sm"
                            variant="ghost"
                            className="h-9 w-9 p-0 text-muted-foreground hover:text-foreground"
                            onClick={() => { setCouponResult(null); setCouponInput(''); }}
                            title={t('removeCoupon')}
                          >
                            <X className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                      {/* Result: valid coupon */}
                      {couponResult?.valid && (
                        <StatusMessage kind="status" className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 rounded-md px-2.5 py-1.5">
                          <Tag className="w-3 h-3 flex-shrink-0" />
                          <span>
                            <strong>{couponResult.appliedCode}</strong>:&nbsp;
                            {couponResult.discount_cents > 0
                              ? `−${formatPrice(couponResult.discount_cents, course.currency, language, priceBasis)}`
                              : t('couponFree')}
                          </span>
                        </StatusMessage>
                      )}
                      {couponResult?.valid && (
                        <CouponPrice
                          originalCents={unitPrice(purchaseType)}
                          coupon={couponResult}
                          currency={course.currency}
                          isCompany={isCompanyView}
                          hideFinal={course.coaching_price_cents > 0}
                        />
                      )}
                      {/* Result: invalid coupon */}
                      {couponResult && !couponResult.valid && (
                        <StatusMessage kind="error" id="coupon-error" className="text-xs">
                          {couponRefusalText(t, couponResult, (cents) => formatPrice(cents, course.currency, language, priceBasis))}
                        </StatusMessage>
                      )}
                    </div>
                  )}

                  {/* Cohort picker – only shown if there is more than one */}
                  {cohorts.length > 1 && (
                    <div role="group" aria-labelledby="cohort-label">
                      <p id="cohort-label" className="text-sm font-medium text-foreground mb-2">{t('selectCohort')}</p>
                      <div className="space-y-2">
                        {cohorts.map(cohort => (
                          <button
                            key={cohort.id}
                            type="button"
                            aria-pressed={selectedCohortId === cohort.id}
                            onClick={() => !cohort.is_full && setSelectedCohortId(cohort.id)}
                            disabled={cohort.is_full}
                            className={`w-full text-left px-4 py-3 rounded-lg border transition-colors ${
                              selectedCohortId === cohort.id
                                ? 'border-accent bg-accent/10'
                                : cohort.is_full
                                ? 'border-border bg-muted/40 cursor-not-allowed'
                                : 'border-border hover:border-accent/50 bg-card'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <SelectedMark selected={selectedCohortId === cohort.id} />
                              <div className="mr-auto">
                                <p className="font-medium text-sm text-foreground">{cohortDisplayName(cohort, t('selfPaced'))}</p>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                  {cohortStartText(cohort)}
                                </p>
                              </div>
                              {cohort.is_full ? (
                                <Badge variant="secondary" className="flex-shrink-0">{t('cohortFull')}</Badge>
                              ) : cohort.spots_left !== null ? (
                                <span className="text-xs text-muted-foreground flex-shrink-0 flex items-center gap-1">
                                  <Users className="w-3 h-3" />
                                  {t('cohortSpotsLeft', { count: cohort.spots_left })}
                                </span>
                              ) : null}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* One cohort: show info discreetly */}
                  {cohorts.length === 1 && (
                    <p className="text-sm text-muted-foreground">
                      {cohortStartText(cohorts[0])}
                      {cohorts[0].spots_left !== null && (
                        <span className="ml-2">· {t('cohortSpotsLeft', { count: cohorts[0].spots_left })}</span>
                      )}
                    </p>
                  )}

                  {needsWithdrawalConsent({ isCompany: isCompanyView, isFree: course.is_free }) && (
                    <WithdrawalConsent
                      kind={purchaseType}
                      checked={withdrawalAccepted}
                      onChange={setWithdrawalAccepted}
                    />
                  )}

                  <Button
                    size="lg"
                    onClick={handleEnroll}
                    disabled={enrollMutation.isPending || !selectedCohortId
                      || consentBlocksPurchase({ isCompany: isCompanyView, isFree: course.is_free, accepted: withdrawalAccepted })}
                  >
                    {enrollMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    {enrollMutation.isPending && !course.is_free
                      ? t('redirectingToPayment')
                      : course.is_free
                        ? t('startCourseFree')
                        : purchaseType === 'bundle' && course.coaching_price_cents > 0
                          ? t('withCoaching')
                          : t('buyCourse')}
                    {!enrollMutation.isPending && (course.is_free
                      ? <CheckCircle className="w-4 h-4 ml-2" />
                      : <Lock className="w-4 h-4 ml-2" />
                    )}
                  </Button>

                  {isCompanyView && !course.is_free && (
                    <div className="space-y-3">
                      {/* Card and invoice go to the company's net price (+ VAT per the tax profile). */}
                      {user ? (
                        unitPrice(purchaseType) > 0 && !(couponResult?.valid && couponShownFinal <= 0 && couponResult.final_price_cents > 0) && (
                          <InvoiceOrderForm
                            target={{ kind: 'course', courseId: course.id, cohortId: selectedCohortId ?? '', purchaseType }}
                            netCents={couponResult?.valid ? couponResult.final_price_cents : unitPrice(purchaseType)}
                            currency={course.currency ?? 'SEK'}
                            couponCode={couponResult?.valid ? couponResult.appliedCode : undefined}
                            disabled={!selectedCohortId}
                            onOrdered={() => {
                              setInvoiceDone(true);
                              queryClient.invalidateQueries({ queryKey: ['enrollment'] });
                              queryClient.invalidateQueries({ queryKey: ['course-cohorts'] });
                            }}
                          />
                        )
                      ) : (
                        <p className="text-sm text-muted-foreground">{t('companyLoginHint')}</p>
                      )}
                      {taxApplies(taxProfile) && (
                        <p className="text-xs text-muted-foreground">{t(showVat ? 'companyPriceNoteInclTax' : 'companyPriceNote', { tax: taxName(taxProfile, language) })}</p>
                      )}
                    </div>
                  )}

                  {enrollError && (
                    <StatusMessage kind="error" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm">
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                      <span>
                        {enrollError}
                        {invoicePending && (
                          <>
                            {' '}
                            <Link to={contactHref(language, course.title)} className="underline underline-offset-2 hover:no-underline">{t('invoicePendingContact')}</Link>
                          </>
                        )}
                      </span>
                    </StatusMessage>
                  )}
                </div>
              )}

              {!user && (
                <p className="text-sm text-muted-foreground mt-3">
                  {t('alreadyAccount')}{' '}
                  <Link to={route('login', language)} className="text-accent underline underline-offset-2 hover:no-underline">{t('logIn')}</Link>
                </p>
              )}
            </div>

            <div className="space-y-3">
              {/* Main media: trailer video or cover image */}
              <div className="rounded-xl overflow-hidden aspect-video card-shadow border border-border bg-muted">
                {trailerUrl ? (
                  videoEmbed ? (
                    <EmbedGate src={videoEmbed} title={course.title}>
                      <iframe
                        src={videoEmbed}
                        className="w-full h-full"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        title={course.title}
                      />
                    </EmbedGate>
                  ) : (
                    <video
                      src={trailerUrl}
                      aria-label={course.title}
                      controls
                      className="w-full h-full"
                      poster={course.cover_image_url ?? undefined}
                    />
                  )
                ) : course.cover_image_url ? (
                  <img src={course.cover_image_url} alt={course.title} lang={courseLang} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full bg-muted flex items-center justify-center">
                    <BookOpen className="w-16 h-16 text-muted-foreground/30" />
                  </div>
                )}
              </div>

              {/* Smaller cover image shown below when trailer is present */}
              {trailerUrl && course.cover_image_url && (
                <div className="w-32 rounded-lg overflow-hidden border border-border aspect-video">
                  <img src={course.cover_image_url} alt={course.title} lang={courseLang} className="w-full h-full object-cover" />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Reviews section — only shown if there are approved reviews with text */}
      {displayReviews.length > 0 && (
        <div className="container mx-auto px-4 py-10">
          <h2 className="font-display text-xl font-semibold text-foreground mb-6 flex items-center gap-2">
            <Star className="w-5 h-5 text-amber-400 fill-amber-400" />
            {t('reviewsTitle')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {displayReviews.map(review => (
              <div key={review.id} className="bg-card border border-border rounded-xl p-5 card-shadow flex flex-col gap-3">
                {/* Stars */}
                <StarRating value={review.rating} />
                {/* Quote */}
                <p className="text-sm text-foreground leading-relaxed italic flex-1">
                  "{review.review_text!.length > 160
                    ? review.review_text!.slice(0, 160) + '…'
                    : review.review_text}"
                </p>
                {/* Name + title */}
                <div>
                  <p className="text-sm font-medium text-foreground">{review.display_name}</p>
                  {review.display_title && (
                    <p className="text-xs text-muted-foreground">{review.display_title}</p>
                  )}
                  {review.source && review.source !== 'platform' && (
                    <p className="text-xs text-muted-foreground italic mt-0.5">
                      {t('publishedWithPermission')}{REVIEW_SOURCE_KEYS[review.source as string] ? t(REVIEW_SOURCE_KEYS[review.source as string]) : ''}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="container mx-auto px-4 py-10">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="md:col-span-2">
            <h2 className="font-display text-2xl font-semibold mb-5">{t('courseContent')}</h2>
            {course.modules.length === 0 ? (
              <p className="text-muted-foreground">{t('noModulesYet')}</p>
            ) : (
              <Accordion type="multiple" defaultValue={[course.modules[0]?.id]} className="space-y-3">
                {course.modules.map((mod) => (
                  <AccordionItem
                    key={mod.id}
                    value={mod.id}
                    className="bg-card border border-border rounded-lg overflow-hidden px-0"
                  >
                    <AccordionTrigger className="px-5 py-4 hover:no-underline font-medium text-left">
                      <span lang={courseLang} className="font-display font-semibold">{mod.title}</span>
                    </AccordionTrigger>
                    <AccordionContent className="px-5 pb-4">
                      <ul className="space-y-2">
                        {mod.lessons.map((lesson) => {
                          const icon = lesson.has_video ? (
                            <Play className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                          ) : (
                            <FileText className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                          );
                          return (
                            <li key={lesson.id} className="border-t border-border first:border-0">
                              {lesson.is_free_preview ? (
                                <Link
                                  to={route('appLesson', language, lesson.id)}
                                  className="flex items-center gap-3 py-2 group"
                                >
                                  {icon}
                                  <span lang={courseLang} className="text-sm text-foreground group-hover:text-primary group-hover:underline underline-offset-4">
                                    {lesson.title}
                                  </span>
                                  <Badge variant="secondary" className="ml-auto text-xs shrink-0">{t('preview')}</Badge>
                                </Link>
                              ) : (
                                <div className="flex items-center gap-3 py-2">
                                  {icon}
                                  <span lang={courseLang} className="text-sm text-foreground">{lesson.title}</span>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            )}
          </div>

          {course.resources.some((res) => safeHttpUrl(res.url)) && (
            <div>
              <h2 className="font-display text-2xl font-semibold mb-5">{t('resources')}</h2>
              <div className="bg-card border border-border rounded-xl overflow-hidden card-shadow">
                <ul className="divide-y divide-border">
                  {/* Web addresses only: the links are written by instructors. */}
                  {course.resources.filter((res) => safeHttpUrl(res.url)).map((res) => (
                    <li key={res.id}>
                      <a
                        href={safeHttpUrl(res.url)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 px-4 py-3 hover:bg-muted transition-colors"
                      >
                        <ExternalLink className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                        <span lang={courseLang} className="text-sm font-medium text-foreground">{res.title}</span>
                        {res.resource_type === 'pdf' && (
                          <Badge variant="secondary" className="text-xs ml-auto">{t('pdf')}</Badge>
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>
      </main>
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
