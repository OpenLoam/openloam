import type { Language } from '@/contexts/languageContextValue';
import { route } from '@/lib/routes';
import { useRef, useState } from 'react';
import { EmbedGate } from '@/components/EmbedGate';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { useModules } from '@/hooks/useModules';
import { moduleForCampaignItemType } from '@/modules/registry';
import { toIframeSrc } from '@/lib/videoEmbed';
import { siteConfig } from '@/config/site';
import { StatusMessage } from '@/components/StatusMessage';
import { functionErrorText } from '@/lib/functionError';
import { CountdownTimer } from '@/components/CountdownTimer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Copy, Check, Gift, ArrowRight, Loader2, MapPin, Monitor, CalendarDays, ExternalLink } from 'lucide-react';
import type { Campaign, CampaignItem, Coupon } from '@/hooks/useCampaign';
import { localizedCampaign } from './campaignContext';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { Captcha, captchaEnabled, type CaptchaHandle } from '@/components/Captcha';
import { contentLang } from '@/lib/languages';
import { localized } from '@/lib/contentTranslations';
import { useTextLang } from '@/hooks/useTextLang';

/**
 * The campaign page's parts. The same components are used by the regular layout in
 * `CampaignPage` and by the campaign blocks (`src/components/blocks/campaignBlocks.tsx`),
 * so the payment and module guards exist in only one place.
 */

// ─── Helper functions ────────────────────────────────────────────────────────

function formatPrice(cents: number | null): string {
  if (cents == null) return '';
  return new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK', maximumFractionDigits: 0 }).format(cents / 100);
}

function discountedPrice(cents: number, coupon: Coupon): number {
  if (!coupon) return cents;
  if (coupon.discount_type === 'percent') return Math.round(cents * (1 - coupon.discount_value / 100));
  return Math.max(0, cents - coupon.discount_value);
}

function itemPath(type: string, slug: string | null, language: Language): string {
  if (!slug) return '#';
  if (type === 'course')    return route('courses', language, slug);
  if (type === 'service')   return route('services', language, slug);
  if (type === 'blog_post') return route('blog', language, slug);
  return '#'; // events have no public page
}

/** The campaign's own label if there is one, otherwise the item's title. */
function labelField(item: CampaignItem, language: Language): 'custom_label' | 'title' {
  const hasOwnLabel = localized(item, 'custom_label', language) !== '';
  return hasOwnLabel ? 'custom_label' : 'title';
}

function itemLabel(item: CampaignItem, language: Language): string {
  return localized(item, labelField(item, language), language);
}

// ─── Hero ───────────────────────────────────────────────────────────────────

export function CampaignHero({ campaign, title: titleOverride, subtitle: subtitleOverride, headingLevel = 'h1', roomBelow }: {
  campaign: Campaign;
  title?: string;
  subtitle?: string;
  /** h1 at the top of the page; h2 if another block already comes first. */
  headingLevel?: 'h1' | 'h2';
  /** Extra space at the bottom (CSS length), for the next section's edge on a block page. */
  roomBelow?: string;
}) {
  const { language } = useLanguage();
  const textLang = useTextLang();
  const loc = localizedCampaign(campaign, language);
  const title = titleOverride?.trim() || loc.title;
  const description = subtitleOverride?.trim() || loc.description;
  const H = headingLevel;
  const titleLang = titleOverride?.trim() ? undefined : textLang.ofText(campaign, 'title');
  const descriptionLang = subtitleOverride?.trim() ? undefined : textLang.ofText(campaign, 'description');

  return (
    <section className="relative">
      {campaign.cover_image_url ? (
        <div className={`relative h-64 md:h-96 overflow-hidden${roomBelow ? ' box-content' : ''}`} style={roomBelow ? { paddingBottom: roomBelow } : undefined}>
          <img src={campaign.cover_image_url} alt={title} lang={titleLang} className={`${roomBelow ? 'absolute inset-0 ' : ''}w-full h-full object-cover`} />
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent" />
          <div className="absolute bottom-0 left-0 right-0 p-8 text-white" style={roomBelow ? { paddingBottom: `calc(2rem + ${roomBelow})` } : undefined}>
            <H lang={titleLang} className="font-display text-3xl md:text-5xl font-bold mb-2">{title}</H>
            {description && <p lang={descriptionLang} className="text-lg text-white/80 max-w-2xl">{description}</p>}
          </div>
        </div>
      ) : (
        <div className="bg-gradient-to-br from-primary/10 to-accent/10 py-16 px-4 text-center" style={roomBelow ? { paddingBottom: `calc(4rem + ${roomBelow})` } : undefined}>
          <H lang={titleLang} className="font-display text-3xl md:text-5xl font-bold text-foreground mb-4">{title}</H>
          {description && <p lang={descriptionLang} className="text-lg text-muted-foreground max-w-2xl mx-auto">{description}</p>}
        </div>
      )}
    </section>
  );
}

// ─── Countdown ─────────────────────────────────────────────────────────────

export function CampaignCountdown({ campaign }: { campaign: Campaign }) {
  return <CountdownTimer targetDate={campaign.ends_at} className="py-4" />;
}

// ─── Coupon ─────────────────────────────────────────────────────────────────

/** The coupon banner. Renders nothing when the payments module is off or the campaign has no coupon. */
export function CampaignCoupon({ campaign }: { campaign: Campaign }) {
  const { t } = useTranslation('kampanj');
  const { language } = useLanguage();
  const { paymentsAllowed } = useModules();
  const [copied, setCopied] = useState(false);
  const coupon = campaign.coupon;
  if (!paymentsAllowed || !coupon) return null;

  const copy = () => {
    navigator.clipboard.writeText(coupon.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
      <div>
        <p className="text-sm text-muted-foreground mb-1">{t('public.couponApplied')}</p>
        <div className="flex items-center gap-2">
          <span className="font-mono text-2xl font-bold tracking-widest text-primary">{coupon.code}</span>
          <Badge variant="outline">
            {coupon.discount_type === 'percent'
              ? t('public.discountPercent', { value: coupon.discount_value })
              : t('public.discountAmount', {
                  amount: new Intl.NumberFormat(localeFor(language), { style: 'currency', currency: 'SEK', maximumFractionDigits: 0 })
                    .format(coupon.discount_value / 100),
                })}
          </Badge>
        </div>
      </div>
      <Button variant="outline" className="gap-2 shrink-0" onClick={copy}>
        {copied ? <Check className="w-4 h-4 text-green-600 dark:text-green-400" /> : <Copy className="w-4 h-4" />}
        {copied ? t('public.copied') : t('public.copyCoupon')}
      </Button>
    </div>
  );
}

// ─── Video and body text (the regular layout; the block version uses the video and text blocks) ─

export function CampaignVideo({ campaign }: { campaign: Campaign }) {
  const { language } = useLanguage();
  const src = toIframeSrc(campaign.video_url);
  if (!src) return null;
  const { title } = localizedCampaign(campaign, language);
  return (
    <section>
      <div className="relative w-full" style={{ paddingTop: '56.25%' }}>
        <EmbedGate src={src} title={title} className="absolute inset-0 rounded-xl">
          <iframe
            src={src}
            title={title}
            className="absolute inset-0 w-full h-full rounded-xl"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </EmbedGate>
      </div>
    </section>
  );
}

export function CampaignBody({ campaign }: { campaign: Campaign }) {
  const { language } = useLanguage();
  const textLang = useTextLang();
  const { body } = localizedCampaign(campaign, language);
  if (!body) return null;
  return (
    <section>
      <div lang={textLang.ofText(campaign, 'body')} className="prose dark:prose-invert prose-neutral max-w-none" dangerouslySetInnerHTML={{ __html: renderSafeHtml(body) }} />
    </section>
  );
}

// ─── Offers (courses and services, events, blog posts) ─────────────────

export function CampaignOffers({ campaign, productsHeading, eventsHeading, postsHeading }: {
  campaign: Campaign;
  productsHeading?: string;
  eventsHeading?: string;
  postsHeading?: string;
}) {
  const { t } = useTranslation('kampanj');
  const { language } = useLanguage();
  const textLang = useTextLang();
  const { isEnabled, isPathEnabled, paymentsAllowed } = useModules();
  const isEn = contentLang(language) === 'en';

  // Payments module off: no prices or coupons.
  const coupon = paymentsAllowed ? campaign.coupon : null;
  const couponSuffix = coupon ? `?kupong=${coupon.code}` : '';

  // Items whose module is disabled (e.g. blog posts when the blog is off) are not shown.
  const visibleItems = campaign.items.filter((i) => {
    const mod = moduleForCampaignItemType(i.item_type);
    return !mod || isEnabled(mod);
  });
  const productItems = visibleItems.filter((i) => i.item_type === 'course' || i.item_type === 'service');
  const eventItems   = visibleItems.filter((i) => i.item_type === 'event');
  const blogItems    = visibleItems.filter((i) => i.item_type === 'blog_post');

  if (!productItems.length && !eventItems.length && !blogItems.length) return null;

  const formatEventDate = (start: string | null) => (start
    ? new Intl.DateTimeFormat(isEn ? 'en-SE' : 'sv-SE', {
        weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
      }).format(new Date(start))
    : '');

  return (
    <div className="space-y-16">
      {productItems.length > 0 && (
        <section>
          <h2 className="font-display text-2xl font-bold text-foreground mb-6">
            {productsHeading?.trim() || t('public.products')}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            {productItems.map((item) => {
              const label = itemLabel(item, language);
              const labelLang = textLang.ofText(item, labelField(item, language));
              const path = itemPath(item.item_type, item.slug, language) + couponSuffix;
              const origPrice = item.price_cents;
              const discPrice = origPrice != null && coupon ? discountedPrice(origPrice, coupon) : origPrice;
              return (
                <Link key={item.id} to={path} className="group block rounded-xl border bg-card overflow-hidden hover:shadow-md transition-shadow">
                  {item.cover_image_url && (
                    <div className="h-40 overflow-hidden">
                      <img loading="lazy" src={item.cover_image_url} alt={label} lang={labelLang}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                    </div>
                  )}
                  <div className="p-4">
                    <Badge variant="outline" className="text-xs mb-2">
                      {item.item_type === 'course' ? t('public.typeCourse') : t('public.typeService')}
                    </Badge>
                    <h3 lang={labelLang} className="font-semibold text-foreground mb-2">{label}</h3>
                    {origPrice != null && paymentsAllowed && (
                      <div className="flex items-baseline gap-2">
                        {coupon && discPrice !== origPrice && (
                          <span className="text-sm text-muted-foreground line-through">{formatPrice(origPrice)}</span>
                        )}
                        <span className={`font-bold ${discPrice === 0 ? 'text-success' : 'text-primary'}`}>
                          {discPrice === 0 ? t('public.free') : formatPrice(discPrice)}
                        </span>
                        {coupon && discPrice !== origPrice && (
                          <Badge className="text-xs bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 border-0">{t('public.campaignPrice')}</Badge>
                        )}
                      </div>
                    )}
                    <div className="mt-3 flex items-center text-sm text-primary font-medium">
                      {t('public.viewProduct')} <ArrowRight className="w-4 h-4 ml-1" />
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {eventItems.length > 0 && (
        <section>
          <h2 className="font-display text-2xl font-bold text-foreground mb-6">
            {eventsHeading?.trim() || t('public.events')}
          </h2>
          <div className="space-y-4">
            {eventItems.map((item) => {
              const label = itemLabel(item, language);
              const labelLang = textLang.ofText(item, labelField(item, language));
              const isOnline = item.location_type === 'online';
              const isHybrid = item.location_type === 'hybrid';
              const isFree = item.price_type === 'free';
              return (
                <div key={item.id} className="border border-border rounded-xl p-5 bg-card hover:shadow-md transition-shadow">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      {item.start_time && (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
                          <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                          <span className="capitalize">{formatEventDate(item.start_time)}</span>
                        </div>
                      )}
                      <h3 lang={labelLang} className="font-semibold text-foreground text-base mb-2">{label}</h3>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        {(isOnline || isHybrid) ? (
                          <span className="flex items-center gap-1">
                            <Monitor className="w-3.5 h-3.5" />
                            {isHybrid ? t('public.hybrid') : t('public.online')}
                          </span>
                        ) : item.location_name ? (
                          <span className="flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" />
                            {item.location_name}
                          </span>
                        ) : null}
                        {isFree && (
                          <Badge className="text-xs bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 border-0">{t('public.free')}</Badge>
                        )}
                      </div>
                    </div>
                    {item.cover_image_url && (
                      <div className="shrink-0">
                        <img loading="lazy" src={item.cover_image_url} alt={label} lang={labelLang} className="w-20 h-20 object-cover rounded-lg" />
                      </div>
                    )}
                  </div>
                  {isPathEnabled(route('community', language)) && (
                    <div className="mt-4 pt-3 border-t border-border/50">
                      <Link to={route('community', language)} className="inline-flex items-center gap-1.5 text-sm text-primary font-medium hover:underline">
                        <ExternalLink className="w-3.5 h-3.5" />
                        {t('public.bookSpot')}
                      </Link>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {blogItems.length > 0 && (
        <section>
          <h2 className="font-display text-2xl font-bold text-foreground mb-6">
            {postsHeading?.trim() || t('public.readMore')}
          </h2>
          <div className="space-y-3">
            {blogItems.map((item) => {
              const label = itemLabel(item, language);
              const labelLang = textLang.ofText(item, labelField(item, language));
              const path = item.slug ? route('blog', language, item.slug) : '#';
              return (
                <Link key={item.id} to={path}
                  className="group flex items-center gap-4 rounded-xl border bg-card p-4 hover:shadow-md transition-shadow">
                  {item.cover_image_url && (
                    <div className="shrink-0 w-16 h-16 rounded-lg overflow-hidden">
                      <img loading="lazy" src={item.cover_image_url} alt={label} lang={labelLang}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                    </div>
                  )}
                  <span lang={labelLang} className="font-medium text-foreground group-hover:text-primary transition-colors flex-1">{label}</span>
                  <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

// ─── Freebie / lead capture ─────────────────────────────────────────────────

/**
 * The freebie form. The flow towards `claim-campaign-freebie` is unchanged.
 * `disabled` (editor preview): the form is shown but sends nothing.
 */
export function CampaignFreebie({ campaign, disabled = false }: { campaign: Campaign; disabled?: boolean }) {
  const { t } = useTranslation('kampanj');
  const { language } = useLanguage();
  const [state, setState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  // The box starts unticked: a pre-ticked box is not consent.
  const [form, setForm] = useState({ name: '', email: '', newsletter: false });
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaRef = useRef<CaptchaHandle>(null);
  if (!campaign.freebie_type) return null;
  const { freebieTitle, freebieDesc } = localizedCampaign(campaign, language);

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    if (disabled || !form.email) return;
    setState('loading');
    try {
      const res = await fetch(`${siteConfig.supabase.url}/functions/v1/claim-campaign-freebie`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': siteConfig.supabase.anonKey,
          'Authorization': `Bearer ${siteConfig.supabase.anonKey}`,
        },
        body: JSON.stringify({
          campaign_id: campaign.id,
          email: form.email.trim(),
          name: form.name.trim() || undefined,
          subscribed_to_newsletter: form.newsletter,
          captcha_token: captchaToken ?? undefined,
          // The language the signup was made in (for the email to leads without an account)
          language: contentLang(language),
        }),
      });
      const data = await res.json();
      // The Turnstile token is single-use.
      captchaRef.current?.reset();
      setCaptchaToken(null);
      if (data.success) {
        // The answer is the same for everyone: whether there was a seat, or an earlier sign-up, is in the email.
        setState('success');
      } else {
        console.error('claim-campaign-freebie error:', res.status, data);
        setError(data?.error === 'captcha_failed' ? t('public.freebie.errorCaptcha')
          : data?.error === 'rate_limited' ? t('public.freebie.errorRateLimited')
          : functionErrorText(t, data) ?? `HTTP ${res.status}`);
        setState('error');
      }
    } catch (err) {
      console.error('claim-campaign-freebie fetch error:', err);
      setError(String(err));
      setState('error');
    }
  }

  // Ids per campaign, so two forms on the same page do not collide.
  const id = (field: string) => `freebie-${field}-${campaign.id}`;

  return (
    <section className="rounded-2xl border bg-gradient-to-br from-indigo-50 to-purple-50 dark:from-indigo-950/30 dark:to-purple-950/30 p-8">
      <div className="flex flex-col md:flex-row gap-8 items-start">
        {campaign.freebie_cover_image_url && (
          <div className="shrink-0">
            <img loading="lazy" src={campaign.freebie_cover_image_url} alt={freebieTitle ?? ''} className="w-40 h-52 object-cover rounded-xl shadow-md" />
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-3">
            <Gift className="w-5 h-5 text-indigo-600 dark:text-indigo-300" />
            <span className="text-sm font-semibold text-indigo-700 dark:text-indigo-300 uppercase tracking-wide">{t('public.freebie.claimTitle')}</span>
          </div>
          {freebieTitle && <h2 className="font-display text-2xl font-bold text-foreground mb-2">{freebieTitle}</h2>}
          {freebieDesc && <p className="text-muted-foreground mb-6">{freebieDesc}</p>}

          {state === 'success' ? (
            <StatusMessage kind="status" className="flex items-center gap-2 text-green-700 dark:text-green-300 bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 rounded-lg p-4">
              <Check className="w-5 h-5 shrink-0" />
              <p>{t('public.freebie.success')}{form.newsletter && ` ${t('public.freebie.confirmNewsletter')}`}</p>
            </StatusMessage>
          ) : (
            <form onSubmit={claim} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label htmlFor={id('name')} className="text-sm">{t('public.freebie.nameLabel')}</Label>
                  <Input
                    id={id('name')} type="text" autoComplete="name" placeholder={t('public.freebie.namePlaceholder')}
                    value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="bg-white/80 dark:bg-background"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={id('email')} className="text-sm">{t('public.freebie.emailLabel')} *</Label>
                  <Input
                    id={id('email')} type="email" autoComplete="email" required placeholder={t('public.freebie.emailPlaceholder')}
                    value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} className="bg-white/80 dark:bg-background"
                  />
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Checkbox
                  id={id('newsletter')} checked={form.newsletter}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, newsletter: !!v }))} className="mt-0.5"
                />
                <Label htmlFor={id('newsletter')} className="text-sm text-muted-foreground cursor-pointer">
                  {t('public.freebie.newsletterOptIn')}
                </Label>
              </div>
              {!disabled && <Captcha ref={captchaRef} onToken={setCaptchaToken} language={language} />}
              {state === 'error' && <StatusMessage kind="error" className="text-sm">{error ?? t('public.freebie.error')}</StatusMessage>}
              <Button type="submit" disabled={disabled || state === 'loading' || (captchaEnabled && !captchaToken)} className="gap-2 bg-indigo-600 text-white hover:bg-indigo-700">
                {state === 'loading'
                  ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('public.freebie.claiming')}</>
                  : <><Gift className="w-4 h-4" /> {t('public.freebie.claimButton')}</>}
              </Button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
