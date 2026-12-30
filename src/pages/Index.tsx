import { MotionWords } from '@/components/MotionWords';
import { Link } from 'react-router-dom';
import { EmbedGate } from '@/components/EmbedGate';
import { Helmet } from 'react-helmet-async';
import { useTranslation } from 'react-i18next';
import { headerVideoSrc } from '@/lib/videoEmbed';
import { useQuery } from '@tanstack/react-query';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteName } from '@/hooks/useSiteName';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { useRegisterTuckedHero } from '@/hooks/useTuckedHero';
import { useModules } from '@/hooks/useModules';
import { campaignPath } from '@/lib/blocks/paths';
import { route } from '@/lib/routes';
import { Button } from '@/components/ui/button';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { SystemPage } from '@/components/SystemPage';
import { ArrowRight, Star, Clock, Play, Megaphone } from 'lucide-react';
import { resolveFeatureIcon } from '@/lib/featureIcons';
import { formatDateShort, localeFor } from '@/lib/formatDate';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { isMissingColumn } from '@/lib/campaignPagesAdmin';
import { localized, withTranslations, type Translations } from '@/lib/contentTranslations';
import { useTextLang } from '@/hooks/useTextLang';

type TagName = { name: string; name_en: string | null; translations?: Translations };

type IndexPost = {
  title: string;
  slug: string;
  cover_image_url: string | null;
  video_url: string | null;
  published_at: string | null;
  lang: string;
  blog_post_tags?: { tag_id: string; blog_tags: TagName | null }[] | null;
};

type IndexService = {
  title: string;
  title_en: string | null;
  slug: string;
  description: string | null;
  description_en: string | null;
  service_type: string | null;
  price_cents: number | null;
  currency: string | null;
  translations?: Translations;
  service_categories?: TagName | null;
};

/** The start page's built-in look (content from the old Page content tab), when no block version is published. */
function LegacyHome() {
  const { t } = useTranslation('index');
  const { t: tNav } = useTranslation('nav');
  const { t: tService } = useTranslation('tjanstsida');
  const { language } = useLanguage();
  const textLang = useTextLang();
  const settings = useSiteSettings();
  const { tokens: designTokens } = useDesignTokens();
  // A disabled module ⇒ its section, buttons and links are not shown, and its data is not fetched.
  const { isEnabled, paymentsAllowed } = useModules();
  const blogOn = isEnabled('blog');
  const servicesOn = isEnabled('services');
  const coursesOn = isEnabled('courses');
  const communityOn = isEnabled('community');
  // A transparent header sits on top of the hero — pull the hero up under the menu bar.
  const heroTuck = designTokens.header.style === 'transparent' ? '-mt-[72px] pt-[72px]' : '';
  useRegisterTuckedHero(heroTuck !== '');

  // Fetch any overriding content from the database (the start page tab in admin)
  const { data: siteContent, isLoading: isSiteContentLoading } = useQuery({
    queryKey: ['site-content-index', language],
    queryFn: async () => {
      const { data } = await supabase
        .from('site_content')
        .select('key, value')
        .eq('page', 'index')
        .eq('lang', language);
      const map: Record<string, string> = {};
      (data ?? []).forEach(r => { map[r.key] = r.value; });
      return map;
    },
    staleTime: 5 * 60 * 1000,
  });

  // Uses the Supabase value if there is one, otherwise the i18n fallback
  const tVars = { ownerName: settings.ownerName };
  const tc = (key: string) => siteContent?.[key] || t(key, tVars);
  // Optional fields: cleared in admin (saved as "") ⇒ hidden. Missing row ⇒ i18n default (as admin shows).
  const tcOptional = (key: string) =>
    (siteContent && key in siteContent ? siteContent[key] : t(key, tVars)).trim();
  const heroBadge = tcOptional('heroTitle1');
  const heroLine2 = tcOptional('heroTagline2');
  const whyTitle = tcOptional('whyTitle');
  const whyDesc = tcOptional('whyDesc');

  const heroVideoSrc = headerVideoSrc(siteContent?.heroVideoUrl, 'ffffff');

  const { data: blogSubtitle } = useQuery({
    queryKey: ['site-content-blogg', language],
    queryFn: async () => {
      const { data } = await supabase
        .from('site_content')
        .select('value')
        .eq('page', 'blogg')
        .eq('lang', language)
        .eq('key', 'subtitle')
        .maybeSingle();
      return data?.value ?? null;
    },
    enabled: blogOn,
  });

  const { data: latestPosts = [] } = useQuery({
    queryKey: ['index-blog-posts', language],
    queryFn: async () => {
      const sel = (column: string) => `title, slug, excerpt, cover_image_url, video_url, published_at, lang, blog_post_tags(tag_id, blog_tags(name, name_en${column}))`;
      // Prefer posts marked for the start page in the current language
      const { data: featured } = await withTranslations<IndexPost[]>((column) => supabase
        .from('blog_posts').select(sel(column))
        .eq('is_published', true).eq('show_on_homepage', true).eq('lang', language)
        .order('published_at', { ascending: false }).limit(3));
      if (featured && featured.length > 0) return featured;
      // Fallback: start page posts regardless of language
      const { data: featuredAny } = await withTranslations<IndexPost[]>((column) => supabase
        .from('blog_posts').select(sel(column))
        .eq('is_published', true).eq('show_on_homepage', true)
        .order('published_at', { ascending: false }).limit(3));
      if (featuredAny && featuredAny.length > 0) return featuredAny;
      // Fallback: latest in the current language
      const { data: latest } = await withTranslations<IndexPost[]>((column) => supabase
        .from('blog_posts').select(sel(column))
        .eq('is_published', true).eq('lang', language)
        .order('published_at', { ascending: false }).limit(3));
      if (latest && latest.length > 0) return latest;
      // Last fallback: latest regardless of language
      const { data: latestAll } = await withTranslations<IndexPost[]>((column) => supabase
        .from('blog_posts').select(sel(column))
        .eq('is_published', true)
        .order('published_at', { ascending: false }).limit(3));
      return latestAll ?? [];
    },
    enabled: blogOn,
  });

  const { data: featuredServices = [] } = useQuery({
    queryKey: ['index-services'],
    queryFn: async () => {
      const sel = (column: string) => `title, title_en, slug, description, description_en, service_type, category_id, price_cents, currency${column}, service_categories(name, name_en${column})`;
      // Try to fetch services marked for the start page
      const { data: homepage } = await withTranslations<IndexService[]>((column) => supabase
        .from('services').select(sel(column))
        .eq('is_published', true).eq('show_on_homepage', true)
        .order('sort_order').limit(6));
      if (homepage && homepage.length > 0) return homepage;
      // Fallback: show published services in sort_order order
      const { data: fallback } = await withTranslations<IndexService[]>((column) => supabase
        .from('services').select(sel(column))
        .eq('is_published', true).order('sort_order').limit(6));
      return fallback ?? [];
    },
    enabled: servicesOn,
  });

  const { data: hasPublishedCourses = false } = useQuery({
    queryKey: ['has-published-courses'],
    queryFn: async () => {
      // Unlisted courses are not shown on the start page; without the migration all published ones count.
      const count = async (listedOnly: boolean) => {
        let q = supabase.from('courses').select('id', { count: 'exact', head: true }).eq('is_published', true);
        if (listedOnly) q = q.eq('listed', true);
        return q;
      };
      let res = await count(true);
      if (res.error && isMissingColumn(res.error)) res = await count(false);
      return (res.count ?? 0) > 0;
    },
    enabled: coursesOn,
  });

  const showBlog = blogOn && latestPosts.length > 0;
  const showServices = servicesOn && featuredServices.length > 0;
  const showCourses = coursesOn && hasPublishedCourses;

  // Hero buttons (shared between the desktop and mobile layouts)
  const outlineBtn = 'border-current bg-[color-mix(in_srgb,currentColor_15%,transparent)] text-[color:var(--hero-fg)] hover:bg-[color-mix(in_srgb,currentColor_25%,transparent)] hover:text-[color:var(--hero-fg)]';
  const heroButtons = (
    <>
      {communityOn && (
        <Button asChild size="lg" className="bg-[color:var(--hero-fg)] text-[color:var(--hero-fg-inverse)] hover:bg-[color:var(--hero-fg)] hover:opacity-90 font-semibold shadow-lg">
          <Link to={route('community', language)}>
            {tNav('community')}
            <ArrowRight className="w-4 h-4 ml-2" />
          </Link>
        </Button>
      )}
      {showCourses && (
        <Button asChild variant="outline" size="lg" className={outlineBtn}>
          <Link to={route('courses', language)}>{tNav('courses')}</Link>
        </Button>
      )}
      {servicesOn && (
        <Button asChild variant="outline" size="lg" className={outlineBtn}>
          <Link to={route('services', language)}>{tNav('services')}</Link>
        </Button>
      )}
    </>
  );

  // Items 1–3: only filled-in ones are shown (heading or text), icon selectable in admin
  const FEATURES = [1, 2, 3]
    .map((n, i) => ({
      key: n,
      icon: resolveFeatureIcon(siteContent?.[`feature${n}Icon`], i),
      title: tcOptional(`feature${n}Title`),
      desc: tcOptional(`feature${n}Desc`),
    }))
    .filter(f => f.title || f.desc);
  const featureCols = ['', 'md:grid-cols-1 max-w-md', 'md:grid-cols-2 max-w-3xl', 'md:grid-cols-3 max-w-4xl'][FEATURES.length];

  return (
    <>
      <main className={`transition-opacity duration-300 ${isSiteContentLoading ? 'opacity-0' : 'opacity-100'}`}>

      {/* Hero */}
      <section className={`hero-gradient ${heroTuck}`}>
        <div className="container mx-auto px-4 py-14 md:py-20">
          <div className={heroVideoSrc ? 'flex flex-col md:flex-row md:items-center gap-6 md:gap-14' : ''}>

            {/* Badge + H1 — always first, on all screen sizes */}
            <div className={`animate-fade-in ${heroVideoSrc ? 'md:flex-1' : 'max-w-3xl mx-auto text-center'}`}>
              {heroBadge && (
                <div className="inline-flex items-center gap-2 bg-[color-mix(in_srgb,currentColor_15%,transparent)] backdrop-blur-sm rounded-full px-4 py-1.5 text-sm font-medium mb-6">
                  <Star className="w-3.5 h-3.5" />
                  <span>{heroBadge}</span>
                </div>
              )}
              <h1 className="font-display text-4xl md:text-5xl lg:text-6xl font-bold leading-tight mb-6">
                <MotionWords text={tc('heroTagline1')} />
                {heroLine2 && (<><br /><span className="text-[color:var(--hero-fg-muted)]">{heroLine2}</span></>)}
              </h1>

              {/* Description + buttons: visible on desktop (hidden on mobile when a video exists) */}
              <p className={`text-lg md:text-xl text-[color:var(--hero-fg-muted)] mb-8 max-w-xl leading-relaxed ${heroVideoSrc ? 'hidden md:block' : 'mx-auto'}`}>
                {tc('heroDesc')}
              </p>
              <div className={`flex flex-wrap gap-3 ${heroVideoSrc ? 'hidden md:flex' : 'justify-center'}`}>
                {heroButtons}
              </div>
            </div>

            {/* Video */}
            {heroVideoSrc && (
              <div className="md:flex-1 w-full">
                <div className="relative w-full rounded-xl overflow-hidden shadow-2xl" style={{ paddingBottom: '56.25%' }}>
                  <EmbedGate src={heroVideoSrc} title={t('heroVideoTitle')} className="absolute inset-0">
                    <iframe
                      src={heroVideoSrc}
                      className="absolute inset-0 w-full h-full"
                      allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                      title={t('heroVideoTitle')}
                    />
                  </EmbedGate>
                </div>
              </div>
            )}

            {/* Description + buttons: visible on mobile only, under the video */}
            {heroVideoSrc && (
              <div className="md:hidden w-full">
                <p className="text-lg text-[color:var(--hero-fg-muted)] mb-8 leading-relaxed">
                  {tc('heroDesc')}
                </p>
                <div className="flex flex-wrap gap-3">
                  {heroButtons}
                </div>
              </div>
            )}

          </div>
        </div>
      </section>

      {/* Features */}
      <section className="section-y">
        <div className="container mx-auto px-4">
          {(whyTitle || whyDesc) && (
          <div className="text-center mb-12">
            {whyTitle && (
              <h2 className="font-display text-3xl md:text-4xl font-semibold text-foreground mb-4">
                {whyTitle}
              </h2>
            )}
            {whyDesc && (
              <p className="text-muted-foreground text-lg max-w-xl mx-auto">
                {whyDesc}
              </p>
            )}
          </div>
          )}
          {FEATURES.length > 0 && (
          <div className={`grid gap-6 mx-auto ${featureCols}`}>
            {FEATURES.map(({ key, icon: Icon, title, desc }) => (
              <div key={key} className="bg-card rounded-xl p-6 card-shadow border border-border">
                <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center mb-4">
                  <Icon className="w-5 h-5 text-accent" />
                </div>
                {title && <h3 className="font-semibold text-foreground mb-2">{title}</h3>}
                {desc && <p className="text-muted-foreground text-sm leading-relaxed">{desc}</p>}
              </div>
            ))}
          </div>
          )}
        </div>
      </section>

      {/* Latest from the blog */}
      {showBlog && (
        <section className="section-y bg-section">
          <div className="container mx-auto px-4 max-w-5xl">
            <div className="text-center mb-10">
              <h2 className="font-display text-3xl font-semibold text-foreground mb-2">{tc('blogTitle')}</h2>
              {blogSubtitle && <p className="text-muted-foreground mb-4">{blogSubtitle}</p>}
              <Button asChild variant="outline" size="sm">
                <Link to={route('blog', language)}>
                  {tc('seeAllPosts')}
                  <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </Link>
              </Button>
            </div>
            <div className="flex flex-wrap justify-center gap-6">
              {latestPosts.map((post: IndexPost) => (
                <Link
                  key={post.slug}
                  to={route('blog', language, post.slug)}
                  className="group bg-card border border-border rounded-xl overflow-hidden card-shadow flex flex-col hover:border-accent/40 transition-colors w-full md:w-[calc(50%-12px)] lg:w-[calc(33.333%-16px)]"
                >
                  <div className="relative">
                    {post.cover_image_url ? (
                      <img loading="lazy" src={post.cover_image_url} alt={post.title} lang={textLang.of(post.lang)} className="w-full h-36 object-cover" />
                    ) : (
                      <div className="w-full h-36 bg-accent/5 flex items-center justify-center text-3xl">
                        {post.video_url ? '🎬' : '✍️'}
                      </div>
                    )}
                    {post.video_url && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center backdrop-blur-sm group-hover:bg-black/70 transition-colors">
                          <Play className="w-4 h-4 text-white fill-white ml-0.5" />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="p-4 flex flex-col flex-1">
                    {post.blog_post_tags?.length > 0 && (
                      <div className="flex flex-wrap gap-1 mb-2">
                        {post.blog_post_tags.map((t) => t.blog_tags && (
                          <Badge key={t.tag_id} lang={textLang.ofText(t.blog_tags, 'name')} variant="secondary" className="text-xs">{localized(t.blog_tags, 'name', language)}</Badge>
                        ))}
                      </div>
                    )}
                    <h3 lang={textLang.of(post.lang)} className="font-semibold text-foreground text-sm mb-1 group-hover:text-accent transition-colors line-clamp-2">
                      {post.title}
                    </h3>
                    {post.published_at && (
                      <span className="text-xs text-muted-foreground mt-auto pt-2">
                        {formatDateShort(new Date(post.published_at), language)}
                      </span>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Services */}
      {showServices && (
        <section className="section-y">
          <div className="container mx-auto px-4 max-w-5xl">
            <div className="text-center mb-10">
              <h2 className="font-display text-3xl font-semibold text-foreground mb-2">{tc('servicesTitle')}</h2>
              <p className="text-muted-foreground mb-4">{tc('servicesDesc')}</p>
              <Button asChild variant="outline" size="sm">
                <Link to={route('services', language)}>
                  {tc('allServices')}
                  <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </Link>
              </Button>
            </div>
            <div className="flex flex-wrap justify-center gap-5">
              {featuredServices.map((service: IndexService) => (
                <Link
                  key={service.slug}
                  to={route('services', language, service.slug)}
                  className="group bg-card border border-border rounded-xl p-5 card-shadow hover:border-accent/40 transition-colors flex flex-col gap-2 w-full sm:w-[calc(50%-10px)] lg:w-[calc(33.333%-14px)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 lang={textLang.ofText(service, 'title')} className="font-semibold text-foreground group-hover:text-accent transition-colors">
                      {localized(service, 'title', language)}
                    </h3>
                    {(service.service_categories?.name || service.service_type) && (
                      <Badge lang={service.service_categories ? textLang.ofText(service.service_categories, 'name') : undefined} variant="secondary" className="text-xs shrink-0">
                        {(service.service_categories && localized(service.service_categories, 'name', language)) || tService(service.service_type === 'coaching' ? 'typeCoaching' : service.service_type === 'workshop' ? 'typeWorkshop' : 'packageBadge')}
                      </Badge>
                    )}
                  </div>
                  {(service.description || service.description_en) && (
                    <p lang={textLang.ofText(service, 'description')} className="text-muted-foreground text-sm line-clamp-2">
                      {localized(service, 'description', language)}
                    </p>
                  )}
                  {service.price_cents != null && paymentsAllowed && (
                    <p className="text-sm font-medium text-foreground mt-auto">
                      {(service.price_cents / 100).toLocaleString(localeFor(language))} {service.currency}
                    </p>
                  )}
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* CTA — hidden if no courses are published */}
      {showCourses && (
        <section className="bg-section section-y">
          <div className="container mx-auto px-4 text-center">
            <h2 className="font-display text-3xl font-semibold mb-4">{tc('ctaTitle')}</h2>
            <p className="text-muted-foreground mb-8 max-w-md mx-auto">
              {tc('ctaDesc')}
            </p>
            <Button asChild size="lg">
              <Link to={route('courses', language)}>
                {tc('seeAllCourses')}
                <ArrowRight className="w-4 h-4 ml-2" />
              </Link>
            </Button>
          </div>
        </section>
      )}

      </main>
    </>
  );
}

/** Campaign banner at the top of the start page, when a campaign is active. */
type BannerCampaign = {
  title: string; title_en: string | null; slug: string;
  description: string | null; description_en: string | null; translations?: Translations;
};

function CampaignBanner() {
  const { language } = useLanguage();
  const textLang = useTextLang();
  const { isEnabled } = useModules();
  const campaignsOn = isEnabled('campaigns');
  // Active campaign for the banner
  const { data: activeCampaign } = useQuery<BannerCampaign | null>({
    queryKey: ['active-campaign-banner'],
    queryFn: async () => {
      const { data } = await withTranslations<BannerCampaign>((column) => supabase
        .from('campaigns')
        .select(`title, title_en, slug, description, description_en${column}`)
        .eq('status', 'active')
        .gte('ends_at', new Date().toISOString())
        .order('starts_at', { ascending: false })
        .limit(1)
        .maybeSingle());
      return data ?? null;
    },
    staleTime: 60_000,
    enabled: campaignsOn,
  });
  const showCampaign = campaignsOn && !!activeCampaign;
  const campaignTitle = activeCampaign ? localized(activeCampaign, 'title', language) : '';
  const campaignDescription = activeCampaign ? localized(activeCampaign, 'description', language) : null;

  return (
    <>
      {/* ── Campaign banner (only shown when an active campaign exists) ── */}
      {showCampaign && activeCampaign && (
        <Link
          to={campaignPath(activeCampaign.slug, language)}
          className="block w-full bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
        >
          <div className="container mx-auto px-4 py-2.5 flex items-center justify-center gap-3 text-sm font-medium">
            <Megaphone className="w-4 h-4 shrink-0" />
            <span lang={textLang.ofText(activeCampaign, 'title')}>{campaignTitle}</span>
            {campaignDescription && (
              // Full strength: a paler text gets below 4.5:1 on the lighter hover background
              <span lang={textLang.ofText(activeCampaign, 'description')} className="hidden sm:inline font-normal">
                — {campaignDescription}
              </span>
            )}
            <ArrowRight className="w-4 h-4 shrink-0" />
          </div>
        </Link>
      )}
    </>
  );
}

/** The start page: block version if one is published, otherwise the built-in look. */
export default function Index() {
  const settings = useSiteSettings();
  const { siteName, siteTagline } = useSiteName();
  const { language } = useLanguage();
  const url = `${settings.siteUrl}${route('home', language)}`;

  return (
    <div className="min-h-screen bg-background">
      <CampaignBanner />

      <Helmet>
        <title>{siteName}</title>
        <meta name="description" content={siteTagline || siteName} />
        <link rel="canonical" href={url} />
        <meta property="og:title" content={siteName} />
        <meta property="og:description" content={siteTagline || siteName} />
        <meta property="og:url" content={url} />
        {settings.ogImageUrl && <meta property="og:image" content={settings.ogImageUrl} />}
      </Helmet>
      <Navbar />

      <SystemPage systemKey="start" legacy={<LegacyHome />} />

      <Footer />
    </div>
  );
}
