import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isPlatformCheckoutError } from '@/lib/checkoutErrors';
import { Helmet } from 'react-helmet-async';
import { Navbar } from '@/components/Navbar';
import { PageHero } from '@/components/PageHero';
import { SystemPage } from '@/components/SystemPage';
import { Footer } from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { isNotConfiguredError } from '@/lib/integrations';
import { useLanguage } from '@/hooks/useLanguage';
import { useTranslation } from 'react-i18next';
import { localeFor } from '@/lib/formatDate';
import { Calendar, Clock, MapPin, Users, LogIn } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { route } from '@/lib/routes';
import { useState, useEffect, useRef } from 'react';
import { downloadICS } from '@/utils/ics';
import { siteConfig } from '@/config/site';
import { functionErrorText } from '@/lib/functionError';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { getNextOccurrences, hasEnded, lastOccurrenceDate, stockholmDate } from '@/lib/eventOccurrences';
import { activeSignupDates, confirmationState, CONFIRM_POLL_MS, CONFIRM_TIMEOUT_MS } from '@/lib/signupStatus';
import { isPurchasedSignup, PURCHASE_COLUMNS, removeEventSignup, signUpAgain } from '@/lib/signupRemoval';
import { contactHref } from '@/lib/contactHref';
import { useModules } from '@/hooks/useModules';
import { ContactToBuy } from '@/components/ContactToBuy';
import { StatusMessage } from '@/components/StatusMessage';
import { WithdrawalConsent } from '@/components/WithdrawalConsent';
import { consentBlocksPurchase, consentBody } from '@/lib/withdrawalConsent';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { contentLang } from '@/lib/languages';
import { localized, type Translations } from '@/lib/contentTranslations';
import { fetchMeetingLink, waitForMeetingLink } from '@/lib/meetingLinks';
import { EVENT_COLUMNS } from '@/lib/publicColumns';
import { useTextLang } from '@/hooks/useTextLang';

/* ─── helpers ─── */
type Event = {
  id: string;
  title: string;
  title_en: string | null;
  description: string | null;
  description_en: string | null;
  translations?: Translations;
  event_type: 'single' | 'recurring';
  recurrence_rule: string | null;
  recurrence_day: number | null;
  recurrence_count: number | null;
  recurrence_until: string | null;
  start_time: string;
  end_time: string | null;
  duration_minutes: number;
  location_type: 'online' | 'physical' | 'hybrid';
  location_name: string | null;
  max_participants: number | null;
  price_type: 'free' | 'paid' | 'donation';
  price_cents: number | null;
  currency: string;
  donation_url: string | null;
};

/** The event awaiting payment confirmation (saved when the URL parameters are cleared). */
type AwaitingPayment = { eventId: string; eventDate: string; startedAt: number };

function ConfirmingDots() {
  const { t } = useTranslation('gemenskap');
  return (
    <span role="status" aria-live="polite" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      {t('payment.confirming')}
      <span aria-hidden="true" className="inline-flex gap-0.5">
        {[0, 1, 2].map(i => (
          <span
            key={i}
            className="h-1.5 w-1.5 rounded-full bg-current animate-pulse motion-reduce:animate-none"
            style={{ animationDelay: `${i * 200}ms` }}
          />
        ))}
      </span>
    </span>
  );
}

function EventCard({ event, userId, awaiting }: { event: Event; userId: string | null; awaiting: AwaitingPayment | null }) {
  const { t } = useTranslation('gemenskap');
  const { paymentsAllowed } = useModules();
  const navigate = useNavigate();
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [signingUp, setSigningUp] = useState(false);
  const [signedUpDates, setSignedUpDates] = useState<Set<string>>(new Set());
  const [localCount, setLocalCount] = useState<number | null>(null);
  const [paymentError, setPaymentError] = useState('');
  const [withdrawalAccepted, setWithdrawalAccepted] = useState(false);

  const textLang = useTextLang();
  const title = localized(event, 'title', language);
  const description = localized(event, 'description', language);
  const isRecurring = event.event_type === 'recurring';
  const dateLocale = localeFor(language);

  // Fetch signup count
  const nextDate = isRecurring
    ? getNextOccurrences(event, 1)[0]
    : new Date(event.start_time);
  // Stockholm date: same as admin and the reminders (event_date + time of day in Europe/Stockholm)
  const dateStr = nextDate ? stockholmDate(nextDate) : '';
  const lastDate = isRecurring ? lastOccurrenceDate(event) : null;

  // Fetch count via RPC so it works for unauthenticated users too
  useEffect(() => {
    if (!dateStr) return;
    supabase
      .rpc('get_event_signup_count', { p_event_id: event.id, p_event_date: dateStr })
      .then(({ data }) => setLocalCount(data ?? 0));
  }, [event.id, dateStr]);
  const signupCount = localCount ?? 0;

  // Is the card waiting for confirmation from the webhook after returning from Stripe?
  const awaitingThis = !!awaiting && awaiting.eventId === event.id && awaiting.eventDate === dateStr;
  const elapsedOf = () => (awaiting ? Date.now() - awaiting.startedAt : 0);
  const stateOf = (rows: ReadonlyArray<{ event_date: string; payment_status: string | null }> | null | undefined) =>
    confirmationState({
      awaiting: awaitingThis,
      rowStatus: rows?.find(r => r.event_date === dateStr)?.payment_status,
      elapsedMs: elapsedOf(),
    });
  // Force a re-render when the deadline has passed so that 'delayed' is shown.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!awaitingThis || !awaiting) return;
    const left = CONFIRM_TIMEOUT_MS - (Date.now() - awaiting.startedAt);
    const id = setTimeout(() => setTick(n => n + 1), Math.max(0, left) + 50);
    return () => clearTimeout(id);
  }, [awaitingThis, awaiting]);

  // Check if current user is signed up
  const { data: myRows, refetch: refetchMine } = useQuery({
    queryKey: ['event-my-signup', event.id, dateStr, userId],
    queryFn: async () => {
      if (!userId || !dateStr) return null;
      const { data } = await supabase
        .from('event_signups')
        .select(`event_date, ${PURCHASE_COLUMNS}`)
        .eq('event_id', event.id)
        .eq('user_id', userId);
      // Only paid/free signups; refunded and pending do not count
      setSignedUpDates(activeSignupDates(data ?? []));
      return data;
    },
    enabled: !!userId && !!dateStr,
    // Refetch every two seconds only while the payment is being confirmed (max ~30 s)
    refetchInterval: query => (stateOf(query.state.data) === 'confirming' ? CONFIRM_POLL_MS : false),
  });
  const confirm = stateOf(myRows);

  const isSignedUp = signedUpDates.has(dateStr);
  // A purchase is kept, also when the event has been made free since.
  const isPurchased = isSignedUp && !!myRows?.some(r => r.event_date === dateStr && isPurchasedSignup(r));
  const isFull = event.max_participants != null && signupCount >= event.max_participants;

  async function handleSignup() {
    if (!userId) { navigate(route('login', language)); return; }
    if (!dateStr) return;
    setSigningUp(true);
    setPaymentError('');
    try {
      if (isSignedUp) {
        // Unsubscribe (free/donation only)
        const result = await removeEventSignup({ event_id: event.id, event_date: dateStr, user_id: userId });
        if (result !== 'removed') {
          setPaymentError(t(result === 'purchased' ? 'errors.cancelPurchased' : result === 'open_payment' ? 'errors.cancelOpenPayment' : 'errors.cancelFailed'));
          queryClient.invalidateQueries({ queryKey: ['event-my-signup', event.id] });
          return;
        }
        setSignedUpDates(prev => { const n = new Set(prev); n.delete(dateStr); return n; });
        setLocalCount(c => Math.max(0, (c ?? 1) - 1));
      } else if (event.price_type === 'paid') {
        // Paid signup → Stripe
        const { data: { session: authSession } } = await supabase.auth.getSession();
        const res = await fetch(
          `${siteConfig.supabase.url}/functions/v1/create-event-checkout-session`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${authSession!.access_token}`,
              'Content-Type': 'application/json',
              apikey: siteConfig.supabase.anonKey,
            },
            body: JSON.stringify({ eventId: event.id, eventDate: dateStr, ...consentBody({ isCompany: false, language }) }),
          },
        );
        const body = await res.json();
        if (!res.ok) { setPaymentError(isNotConfiguredError(body) ? t('common:integrationNotConfigured') : isPlatformCheckoutError(body) ? t('common:paymentsTemporarilyUnavailable') : (body.error === 'amount_too_small' ? t('errors.amountTooSmall') : body.error === 'consent_required' ? t('common:withdrawalConsent.required') : (functionErrorText(t, body) ?? t('errors.generic')))); return; }
        window.location.href = body.url;
      } else {
        // Free / donation signup
        let { error: signupErr }: { error: { code?: string; hint?: string } | null } = await supabase
          .from('event_signups')
          .insert({ event_id: event.id, event_date: dateStr, user_id: userId });
        if (signupErr?.code === '23505') {
          // There is already a row for the date: signed up in another tab, or a purchase from when the event cost money.
          const { data: mine } = await refetchMine();
          if (activeSignupDates(mine ?? []).has(dateStr)) return;
          const again = await signUpAgain(event.id, dateStr);
          if (!again.signedUp && !again.failed) { setPaymentError(t('errors.earlierPurchase')); return; }
          // The refunded row is now a free sign-up: fetched again, so that it is not shown as paid.
          if (again.signedUp) await refetchMine();
          signupErr = again.signedUp ? null : { hint: again.hint };
        }
        if (signupErr) {
          // The database enforces the max count (trigger enforce_event_capacity)
          setPaymentError(signupErr.hint === 'event_full'
            ? t('errors.full')
            : signupErr.hint === 'event_ended'
              ? t('errors.ended')
              : t('errors.signupFailed'));
          return;
        }
        setSignedUpDates(prev => new Set(prev).add(dateStr));
        setLocalCount(c => (c ?? 0) + 1);
        // Download .ics calendar invitation. The link is only given to those who have signed up.
        const link = await fetchMeetingLink('event', event.id).catch(() => null);
        downloadICS({
          title,
          description: event.description,
          startTime: event.start_time,
          eventDate: dateStr,
          durationMinutes: event.duration_minutes,
          locationName: event.location_name,
          locationUrl: link?.url ?? null,
        });
        // Send confirmation email (+ any Discord DM)
        if (userId) {
          const { data: { session: confirmSession } } = await supabase.auth.getSession();
          fetch(
            `${siteConfig.supabase.url}/functions/v1/send-event-confirmation`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                apikey: siteConfig.supabase.anonKey,
                Authorization: `Bearer ${confirmSession?.access_token ?? ''}`,
              },
              body: JSON.stringify({ event_id: event.id, event_date: dateStr }),
            }
          ).then(async r => {
            const body = await r.json().catch(() => ({}));
            if (!r.ok) console.error('[send-event-confirmation] error:', r.status, body);
            else console.log('[send-event-confirmation] ok:', body);
          }).catch(e => console.error('[send-event-confirmation] fetch error:', e));

          // Admin notification is handled by send-event-confirmation (server-side)
        }
      }
    } finally {
      setSigningUp(false);
    }
  }

  const locationLabel = event.location_type === 'online'
    ? t('event.online')
    : event.location_type === 'hybrid'
      ? t('event.hybrid')
      : t('event.physical');

  return (
    <div className="border border-border rounded-xl p-5 bg-card hover:shadow-md transition-shadow">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          {/* Schedule info */}
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
            {isRecurring && event.recurrence_day != null ? (
              <span className="flex items-center gap-1 font-medium text-accent">
                <Calendar className="w-3.5 h-3.5" />
                {event.recurrence_rule && ['weekly', 'biweekly', 'monthly'].includes(event.recurrence_rule) ? t(`rule.${event.recurrence_rule}`) : ''} {t(`days.${event.recurrence_day}`)}
                {nextDate && (
                  <span className="text-muted-foreground font-normal">
                    · {t('event.next')} {nextDate.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' })}
                  </span>
                )}
                {lastDate && (
                  <span className="text-muted-foreground font-normal">
                    · {t('event.until')} {new Date(`${lastDate}T12:00:00`).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' })}
                  </span>
                )}
              </span>
            ) : (
              <span className="flex items-center gap-1 font-medium text-accent">
                <Calendar className="w-3.5 h-3.5" />
                {nextDate?.toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short' })}
              </span>
            )}
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              {new Date(event.start_time).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' })}
              {' · '}{event.duration_minutes} {t('event.minutes')}
            </span>
          </div>

          <div className="flex items-center gap-2 mb-1">
            <h3 lang={textLang.ofText(event, 'title')} className="font-display text-lg font-semibold text-foreground">{title}</h3>
            {event.price_type === 'paid' && event.price_cents && paymentsAllowed && (
              <span className="text-xs font-semibold bg-accent/10 text-accent px-2 py-0.5 rounded-full">
                {Math.round(event.price_cents / 100)} {event.currency}
              </span>
            )}
            {event.price_type === 'free' && (
              <span className="text-xs font-medium bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 px-2 py-0.5 rounded-full">
                {t('event.free')}
              </span>
            )}
            {event.price_type === 'donation' && (
              <span className="text-xs font-medium bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-full">
                {t('event.donation')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-muted-foreground mb-3">
            <span className="flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" />
              {locationLabel}
              {event.location_name ? ` · ${event.location_name}` : ''}
            </span>
            <span className="flex items-center gap-1">
              <Users className="w-3.5 h-3.5" />
              {signupCount}{event.max_participants ? `/${event.max_participants}` : ''} {t('event.signedUp')}
            </span>
          </div>

          {description && (
            <div
              className="text-sm text-muted-foreground prose dark:prose-invert prose-sm max-w-none
                prose-p:text-muted-foreground prose-p:leading-relaxed prose-p:my-1
                prose-a:text-accent"
              lang={textLang.ofText(event, 'description')}
              dangerouslySetInnerHTML={{ __html: renderSafeHtml(description, 'all') }}
            />
          )}

          {event.price_type === 'donation' && event.donation_url && (
            <a
              href={event.donation_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block mt-2 text-xs text-amber-800 dark:text-amber-300 hover:underline"
            >
              {t('event.donate')}
            </a>
          )}

          {event.price_type === 'paid' && (event.price_cents ?? 0) > 0 && paymentsAllowed && userId && !isSignedUp && (
            <div className="mt-3">
              <WithdrawalConsent kind="event" checked={withdrawalAccepted} onChange={setWithdrawalAccepted} />
            </div>
          )}

          {paymentError && (
            <StatusMessage kind="error" className="mt-2 text-xs">{paymentError}</StatusMessage>
          )}
        </div>

        {/* Signup button */}
        <div className="shrink-0 pt-1">
          {event.price_type === 'paid' && !paymentsAllowed && !isSignedUp ? (
            // Payments module off: the event is shown but not sold.
            <ContactToBuy itemTitle={title} size="sm" />
          ) : confirm === 'confirming' ? (
            <ConfirmingDots />
          ) : confirm === 'delayed' ? (
            <StatusMessage kind="status" className="max-w-[12rem] text-xs text-muted-foreground">
              {t('payment.delayed')}
            </StatusMessage>
          ) : !userId ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate(route('login', language))}
              className="gap-1.5"
            >
              <LogIn className="w-3.5 h-3.5" />
              {t('event.logIn')}
            </Button>
          ) : isSignedUp && (isPurchased || event.price_type === 'paid') ? (
            // Not possible to cancel here: the sign-up shows what the payment was for.
            <div className="max-w-[12rem] text-xs text-muted-foreground">
              <p>{t(isPurchased ? 'event.purchased' : 'event.signedUpPaid')}</p>
              <Link to={contactHref(language, title)} className="text-accent underline">{t('event.contactToCancel')}</Link>
            </div>
          ) : isSignedUp ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={handleSignup}
              disabled={signingUp}
            >
              {t('event.cancel')}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={handleSignup}
              disabled={signingUp || isFull
                || (event.price_type === 'paid' && (event.price_cents ?? 0) > 0 && consentBlocksPurchase({ isCompany: false, isFree: false, accepted: withdrawalAccepted }))}
            >
              {signingUp ? <span className="animate-pulse">{t('event.loading')}</span>
                : isFull ? t('event.full')
                : event.price_type === 'paid' && event.price_cents
                  ? t('event.buyTicket', { price: Math.round(event.price_cents / 100) })
                  : t('event.signUp')
              }
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── main page ─── */
function CommunityContent({ native = false }: { native?: boolean }) {
  const { t } = useTranslation('gemenskap');
  const { language } = useLanguage();
  const isEn = contentLang(language) === 'en';
  const [searchParams, setSearchParams] = useSearchParams();
  const paymentStatus = searchParams.get('payment');
  // Latest values in a ref so the effect below is only triggered by paymentStatus/events as before.
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;
  const setSearchParamsRef = useRef(setSearchParams);
  setSearchParamsRef.current = setSearchParams;

  // Fetch published events — must be declared before the useEffect that uses events
  const { data: events = [] } = useQuery({
    queryKey: ['public-events'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select(EVENT_COLUMNS)
        .eq('is_published', true)
        .order('start_time', { ascending: true });
      if (error) throw error;
      return data as Event[];
    },
  });

  const { data: content } = useQuery({
    queryKey: ['site-content-gemenskap', language],
    queryFn: async () => {
      const { data } = await supabase
        .from('site_content')
        .select('key, value')
        .eq('page', 'gemenskap')
        .eq('lang', language);
      const map: Record<string, string> = {};
      (data ?? []).forEach(r => { map[r.key] = r.value; });
      return map;
    },
    enabled: !native,
  });

  const { data: svContent } = useQuery({
    queryKey: ['site-content-gemenskap', 'sv'],
    queryFn: async () => {
      const { data } = await supabase
        .from('site_content')
        .select('key, value')
        .eq('page', 'gemenskap')
        .eq('lang', 'sv');
      const map: Record<string, string> = {};
      (data ?? []).forEach(r => { map[r.key] = r.value; });
      return map;
    },
    enabled: contentLang(language) === 'en' && !native,
  });

  const title = content?.title || (isEn ? svContent?.title || t('defaultTitle') : t('defaultTitle'));
  // Swedish text shown to a visitor who reads the site in English
  const swedish = (key: 'title' | 'body') => (isEn && !content?.[key] && svContent?.[key] ? 'sv' : undefined);
  const body  = content?.body  || (isEn ? svContent?.body  || '' : '');

  // The event awaiting confirmation: read once from the URL and kept in state
  // even when the parameters are cleared below, so the waiting time is not reset.
  const [awaiting] = useState<AwaitingPayment | null>(() => {
    const p = searchParams;
    const eventId = p.get('event_id');
    const eventDate = p.get('event_date');
    return p.get('payment') === 'success' && eventId && eventDate
      ? { eventId, eventDate, startedAt: Date.now() }
      : null;
  });

  // Clear payment param from URL after showing + trigger .ics for paid events (once, also if the events are fetched again)
  const invitedRef = useRef(false);
  useEffect(() => {
    const searchParams = searchParamsRef.current;
    if (paymentStatus === 'success' && events.length > 0) {
      const eventId   = searchParams.get('event_id');
      const eventDate = searchParams.get('event_date');
      const evt       = events.find(e => e.id === eventId);
      if (evt && eventDate && !invitedRef.current) {
        invitedRef.current = true;
        // The link is given once the payment is confirmed. If that takes too long the invitation comes without
        // it; the confirmation email has it.
        void waitForMeetingLink('event', evt.id, { timeoutMs: CONFIRM_TIMEOUT_MS, pollMs: CONFIRM_POLL_MS }).then((link) => downloadICS({
          title:           evt.title,
          description:     evt.description,
          startTime:       evt.start_time,
          eventDate,
          durationMinutes: evt.duration_minutes,
          locationName:    evt.location_name,
          locationUrl:     link?.url ?? null,
        }));
      }
    }
    if (paymentStatus) {
      const t = setTimeout(() => {
        searchParams.delete('payment');
        searchParams.delete('event_id');
        searchParams.delete('event_date');
        setSearchParamsRef.current(searchParams, { replace: true });
      }, 5000);
      return () => clearTimeout(t);
    }
  }, [paymentStatus, events]);

  // Current user — reactive to login/logout
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUserId(data.session?.user?.id ?? null);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_, session) => {
      setUserId(session?.user?.id ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  // Filter: show upcoming single events and all recurring events
  const now = new Date();
  const visibleEvents = events.filter(e => {
    if (e.event_type === 'recurring') return !hasEnded(e, now);
    return new Date(e.start_time) >= now;
  });

  return (
    <>
      <div className="container mx-auto px-4 py-16 max-w-3xl">
        {paymentStatus === 'success' && (
          <StatusMessage kind="status" className="mb-6 rounded-lg bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 px-5 py-4 text-sm text-green-800 dark:text-green-200">
            ✅ {t('payment.success')}
          </StatusMessage>
        )}
        {paymentStatus === 'cancelled' && (
          <StatusMessage kind="status" className="mb-6 rounded-lg bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 px-5 py-4 text-sm text-amber-800 dark:text-amber-200">
            {t('payment.cancelled')}
          </StatusMessage>
        )}

        {/* The block version has heading and text as separate blocks. */}
        {!native && <h1 lang={swedish('title')} className="font-display text-4xl font-bold text-foreground mb-8">{title}</h1>}

        {/* ─── Events section — shown at the top ─── */}
        {visibleEvents.length > 0 && (
          <section className="mb-12">
            <h2 className="font-display text-2xl font-bold text-foreground mb-6">
              {t('upcoming')}
            </h2>
            <div className="space-y-4">
              {visibleEvents.map(event => (
                <EventCard key={event.id} event={event} userId={userId} awaiting={awaiting} />
              ))}
            </div>
          </section>
        )}

        {native ? null : body ? (
          <div
            lang={swedish('body')}
            className="prose dark:prose-invert prose-lg max-w-none
              prose-headings:font-display prose-headings:text-foreground
              prose-p:text-muted-foreground prose-p:leading-relaxed
              prose-li:text-muted-foreground
              prose-a:text-accent
              prose-img:rounded-xl prose-img:border prose-img:border-border"
            dangerouslySetInnerHTML={{ __html: renderSafeHtml(body) }}
          />
        ) : (
          <p className="text-muted-foreground">
            {t('contentSoon')}
          </p>
        )}
      </div>
    </>
  );
}

/** The Community page: block version if one is published, otherwise the built-in look. */
export default function Community() {
  const { t } = useTranslation('gemenskap');
  const { language } = useLanguage();
  const { siteUrl } = useSiteSettings();

  return (
    <>
      <Helmet>
        <title>{t('meta.title', { name: siteConfig.owner.name })}</title>
        <meta
          name="description"
          content={t('meta.description', { name: siteConfig.owner.name })}
        />
        <link rel="canonical" href={`${siteUrl}${route('community', language)}`} />
      </Helmet>

      <Navbar />

      <SystemPage
        systemKey="gemenskap"
        native={<CommunityContent native />}
        legacy={(
          <>
            <PageHero page="gemenskap" align="center" />
            <main><CommunityContent /></main>
          </>
        )}
      />

      <Footer />
    </>
  );
}
