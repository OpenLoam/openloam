import { route } from '@/lib/routes';
import { Helmet } from 'react-helmet-async';
import { EmbedGate } from '@/components/EmbedGate';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { useAddressLanguage } from '@/hooks/useAddressLanguage';
import { useAuth } from '@/hooks/useAuth';
import { formatDate } from '@/lib/formatDate';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, ArrowRight, Loader2, Pencil } from 'lucide-react';
import { CommentArchive } from '@/components/CommentArchive';
import { ShareButtons } from '@/components/ShareButtons';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { siteConfig } from '@/config/site';
import { headerVideoSrc } from '@/lib/videoEmbed';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { localized, withTranslations, type Translations } from '@/lib/contentTranslations';
import { useTextLang } from '@/hooks/useTextLang';
import { PageTitle } from '@/components/PageTitle';

type Post = {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  body: string;
  cover_image_url: string | null;
  cover_focal_point: 'top' | 'center' | 'bottom';
  video_url: string | null;
  discord_url: string | null;
  is_published: boolean;
  published_at: string | null;
  created_at: string;
  lang: string;
  /** Missing before migration 20261211120000. */
  byline?: string | null;
  import_source_id?: string | null;
  /** Missing before migration 20261225170000. */
  show_comment_archive?: boolean;
  blog_post_tags: { tag_id: string; blog_tags: { name: string; name_en: string | null; translations?: Translations } | null }[];
};

type SiblingPost = { title: string; slug: string } | null;

export default function BlogPost() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation('blogg');
  const { language } = useLanguage();
  const addressLanguage = useAddressLanguage();
  const textLang = useTextLang();
  const { isAdmin, loading: authLoading } = useAuth();
  const settings = useSiteSettings();

  const { data: post, isLoading, isError } = useQuery({
    queryKey: ['public-blog-post', slug, isAdmin],
    queryFn: async () => {
      const { data, error } = await withTranslations((column) => {
        const query = supabase
          .from('blog_posts')
          .select(`*, blog_post_tags(tag_id, blog_tags(name, name_en${column}))`)
          .eq('slug', slug);
        // Admin may preview drafts (RLS only lets them through for admin).
        return (isAdmin ? query : query.eq('is_published', true)).single();
      });
      if (error) throw error;
      return data as Post;
    },
    // Wait for auth – otherwise a draft gets a 404 and redirect before admin is known.
    enabled: !!slug && !authLoading,
  });

  const { data: discordCount = null } = useQuery<number | null>({
    queryKey: ['discord-count-post', post?.discord_url],
    queryFn: async () => {
      const res = await fetch(`/api/discord-count?urls=${encodeURIComponent(post!.discord_url!)}`);
      if (!res.ok) return null;
      const data = await res.json() as Record<string, number | null>;
      return data[post!.discord_url!] ?? null;
    },
    enabled: !!post?.discord_url,
    staleTime: 2 * 60 * 1000,
  });

  const { data: siblings } = useQuery({
    queryKey: ['blog-siblings', post?.published_at],
    queryFn: async () => {
      const date = post!.published_at!;
      const [{ data: prev }, { data: next }] = await Promise.all([
        supabase
          .from('blog_posts')
          .select('title, slug')
          .eq('is_published', true)
          .lt('published_at', date)
          .order('published_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('blog_posts')
          .select('title, slug')
          .eq('is_published', true)
          .gt('published_at', date)
          .order('published_at', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ]);
      return { prev: prev as SiblingPost, next: next as SiblingPost };
    },
    enabled: !!post?.published_at,
  });

  if (authLoading || isLoading) {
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

  if (isError || !post) {
    navigate(route('blog', language), { replace: true });
    return null;
  }

  const canonicalUrl = `${settings.siteUrl}${route('blog', addressLanguage(post.lang), post.slug)}`;
  const metaDescription = post.excerpt ?? `${post.title} — ${settings.ownerName}`;
  const videoSrc = headerVideoSrc(post.video_url, '8b7355');
  const ogImage =
    post.cover_image_url ??
    (settings.ogImageUrl || `${settings.siteUrl}/og-default.png`);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: post.title,
    description: metaDescription,
    image: ogImage,
    datePublished: post.published_at ?? post.created_at,
    author: post.byline?.trim()
      ? { '@type': 'Person', name: post.byline.trim() }
      : { '@type': 'Person', name: settings.ownerName, url: settings.siteUrl },
    publisher: {
      '@type': 'Person',
      name: settings.ownerName,
      url: settings.siteUrl,
    },
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
  };

  return (
    <>
      <Helmet>
        <title>{`${post.title} — ${settings.ownerName}`}</title>
        <meta name="description" content={metaDescription} />
        <link rel="canonical" href={canonicalUrl} />

        {/* Open Graph */}
        <meta property="og:type" content="article" />
        <meta property="og:title" content={post.title} />
        <meta property="og:description" content={metaDescription} />
        <meta property="og:url" content={canonicalUrl} />
        <meta property="og:image" content={ogImage} />
        <meta property="og:site_name" content={settings.ownerName} />
        {post.published_at && (
          <meta property="article:published_time" content={post.published_at} />
        )}

        {/* Twitter/X Card */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={post.title} />
        <meta name="twitter:description" content={metaDescription} />
        <meta name="twitter:image" content={ogImage} />

        {/* JSON-LD */}
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Helmet>

      <Navbar />

      {videoSrc ? (
        <div className="w-full bg-black">
          <div className="container mx-auto px-4 max-w-4xl">
            <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
              <EmbedGate src={videoSrc} title={post.title} className="absolute inset-0">
                <iframe
                  src={videoSrc}
                  className="absolute inset-0 w-full h-full"
                  allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  title={post.title}
                />
              </EmbedGate>
            </div>
          </div>
        </div>
      ) : post.cover_image_url ? (
        <div className="relative w-full h-72 md:h-96 overflow-hidden">
          <img
            src={post.cover_image_url}
            alt={post.title}
            lang={textLang.of(post.lang)}
            className={`w-full h-full object-cover ${{ top: 'object-top', center: 'object-center', bottom: 'object-bottom' }[post.cover_focal_point ?? 'center'] ?? 'object-center'}`}
          />
          {isAdmin && (
            <Link
              to={`/admin?edit=${post.id}`}
              className="absolute top-3 right-3 flex items-center gap-1.5 bg-background/90 backdrop-blur-sm text-foreground text-xs font-medium px-3 py-1.5 rounded-full border border-border shadow hover:bg-background transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
              {t('edit')}
            </Link>
          )}
        </div>
      ) : null}

      <main className="container mx-auto px-4 py-12 max-w-reading">
        {!post.is_published && (
          <div role="status" className="mb-6 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
            {t('draftPreview')}
          </div>
        )}
        <div className="flex items-center justify-between mb-8">
          <Link
            to={route('blog', language)}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('allPosts')}
          </Link>
          {isAdmin && !post.cover_image_url && (
            <Link
              to={`/admin?edit=${post.id}`}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground border border-border rounded-full px-3 py-1.5 transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
              {t('edit')}
            </Link>
          )}
        </div>

        <div className="flex items-center gap-3 mb-4 flex-wrap">
          {post.blog_post_tags.map((t) => t.blog_tags && (
            <Badge key={t.tag_id} lang={textLang.ofText(t.blog_tags, 'name')} variant="secondary">
              {localized(t.blog_tags, 'name', language)}
            </Badge>
          ))}
          {post.published_at && (
            <span className="text-sm text-muted-foreground">
              {formatDate(new Date(post.published_at), language)}
            </span>
          )}
          {post.byline?.trim() && (
            <span className="text-sm text-muted-foreground">· {post.byline.trim()}</span>
          )}
        </div>

        <h1 lang={textLang.of(post.lang)} className="font-display text-4xl font-bold text-foreground mb-8 leading-tight">
          {post.title}
        </h1>

        <div
          lang={textLang.of(post.lang)}
          className="prose dark:prose-invert prose-stone max-w-none text-foreground prose-headings:font-display prose-headings:text-foreground prose-a:text-foreground prose-a:decoration-accent"
          dangerouslySetInnerHTML={{ __html: renderSafeHtml(post.body) }}
        />

        {post.discord_url && (() => {
          const discordAppUrl = post.discord_url.replace('https://', 'discord://');
          const commentLabel = discordCount !== null
            ? t('commentCount', { count: discordCount })
            : t('commentAndDiscuss');
          return (
            <div className="mt-10 rounded-lg border border-border bg-muted/40 px-5 py-4 flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-sm text-foreground">
                  {t('joinConversation')}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">{commentLabel}</p>
              </div>
              <div className="shrink-0 flex flex-col items-end gap-1">
                <a
                  href={discordAppUrl}
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-[var(--btn-radius,0.375rem)] bg-discord hover:bg-discord-hover text-white text-sm font-medium px-4 py-2 transition-colors"
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
                    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057.102 18.079.114 18.1.133 18.114a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/>
                  </svg>
                  {t('openInDiscord')}
                </a>
                <a
                  href={post.discord_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t('openInBrowser')}
                </a>
              </div>
            </div>
          );
        })()}

        {/* Only imported posts can have an archive, so other posts ask for nothing. */}
        {post.import_source_id && post.show_comment_archive && <CommentArchive postId={post.id} isAdmin={isAdmin} />}

        <div className="mt-12 pt-8 border-t border-border">
          <ShareButtons
            url={typeof window !== 'undefined' ? window.location.href : canonicalUrl}
            title={post.title}
          />
        </div>

        {siblings && (siblings.prev || siblings.next) && (
          <nav className="mt-8 pt-8 border-t border-border grid grid-cols-2 gap-4">
            <div>
              {siblings.prev && (
                <Link
                  to={route('blog', language, siblings.prev.slug)}
                  className="group flex flex-col gap-1 text-sm"
                >
                  <span className="flex items-center gap-1 text-muted-foreground group-hover:text-foreground transition-colors">
                    <ArrowLeft className="w-3.5 h-3.5" />
                    {t('previous')}
                  </span>
                  <span className="font-medium text-foreground line-clamp-2 group-hover:text-accent transition-colors">
                    {siblings.prev.title}
                  </span>
                </Link>
              )}
            </div>
            <div className="text-right">
              {siblings.next && (
                <Link
                  to={route('blog', language, siblings.next.slug)}
                  className="group flex flex-col gap-1 text-sm items-end"
                >
                  <span className="flex items-center gap-1 text-muted-foreground group-hover:text-foreground transition-colors">
                    {t('next')}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                  <span className="font-medium text-foreground line-clamp-2 group-hover:text-accent transition-colors">
                    {siblings.next.title}
                  </span>
                </Link>
              )}
            </div>
          </nav>
        )}
      </main>

      <Footer />
    </>
  );
}
