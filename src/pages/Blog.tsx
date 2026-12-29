import { route } from '@/lib/routes';
import { Helmet } from 'react-helmet-async';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { formatDateShort } from '@/lib/formatDate';
import { Navbar } from '@/components/Navbar';
import { PageHero } from '@/components/PageHero';
import { SystemPage } from '@/components/SystemPage';
import { Footer } from '@/components/Footer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Loader2, ArrowRight, Play } from 'lucide-react';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { siteConfig } from '@/config/site';
import { postsForLanguage, postsWithTag, tagsForFilter } from '@/lib/blogTags';
import { localized, withTranslations, type Translations } from '@/lib/contentTranslations';
import { useTextLang } from '@/hooks/useTextLang';

type Post = {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  cover_image_url: string | null;
  cover_focal_point: 'top' | 'center' | 'bottom';
  video_url: string | null;
  discord_url: string | null;
  published_at: string | null;
  lang: string;
  blog_post_tags: { tag_id: string; blog_tags: Omit<BlogTag, 'id' | 'lang'> | null }[];
};

type BlogTag = {
  translations?: Translations;
  id: string;
  name: string;
  name_en: string | null;
  slug: string;
  /** NULL = all languages. Missing before migration 20261225180000. */
  lang?: string | null;
};

function PostList() {
  const { t } = useTranslation('blogg');
  const { language } = useLanguage();
  const textLang = useTextLang();
  // The chosen tag is in the address (?tag=<slug>), so that it can be linked to.
  const [searchParams, setSearchParams] = useSearchParams();
  const tagParam = searchParams.get('tag');
  const setActiveTag = (slug: string | null) => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    if (slug) next.set('tag', slug);
    else next.delete('tag');
    return next;
  }, { replace: true, preventScrollReset: true });

  const { data: allPosts = [], isLoading } = useQuery({
    queryKey: ['public-blog-posts'],
    queryFn: async () => {
      const { data, error } = await withTranslations((column) => supabase
        .from('blog_posts')
        .select(`id, title, slug, excerpt, cover_image_url, cover_focal_point, video_url, discord_url, published_at, lang, blog_post_tags(tag_id, blog_tags(name, name_en, slug${column}))`)
        .eq('is_published', true)
        .order('published_at', { ascending: false }));
      if (error) throw error;
      return data as Post[];
    },
  });

  const posts = postsForLanguage(allPosts, language);

  const { data: tags = [], isSuccess: tagsLoaded } = useQuery({
    queryKey: ['public-blog-tags'],
    queryFn: async () => {
      // `*`: `translations` and `lang` exist only after their migrations.
      const { data, error } = await supabase.from('blog_tags').select('*').order('sort_order');
      if (error) throw error;
      return data as BlogTag[];
    },
  });

  // Fetch Discord comment counts for posts that have a discord_url
  const discordUrls = allPosts.map((p) => p.discord_url).filter(Boolean) as string[];
  const { data: discordCounts = {} } = useQuery<Record<string, number | null>>({
    queryKey: ['discord-counts', discordUrls.join(',')],
    queryFn: async () => {
      if (discordUrls.length === 0) return {};
      const res = await fetch(`/api/discord-count?urls=${encodeURIComponent(discordUrls.join(','))}`);
      if (!res.ok) return {};
      return res.json();
    },
    enabled: discordUrls.length > 0,
    staleTime: 2 * 60 * 1000,
  });

  const tagLabel = (tag: BlogTag) => localized(tag, 'name', language);

  // A tag that no longer exists is ignored.
  const activeTag = tagsLoaded && !tags.some((tag) => tag.slug === tagParam) ? null : tagParam;
  const shownTags = tagsForFilter(tags, posts, [language, posts[0]?.lang], activeTag);
  const filtered = activeTag ? postsWithTag(posts, allPosts, activeTag) : posts;

  return (
    <>
      <div className="container mx-auto px-4 section-y max-w-5xl">
        {siteConfig.discord.channelUrl && (
          <div className="flex items-center justify-center gap-3 mb-10 text-sm text-muted-foreground">
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 shrink-0 text-discord">
              <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057.102 18.079.114 18.1.133 18.114a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/>
            </svg>
            <span>
              <Trans
                t={t}
                i18nKey="discordCta"
                components={{ channel: <a href={siteConfig.discord.channelUrl} rel="noopener noreferrer" className="text-discord underline underline-offset-2 hover:no-underline" /> }}
              />{' '}
              {siteConfig.discord.inviteUrl && <a href={siteConfig.discord.inviteUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:no-underline">{t('discordJoin')}</a>}
            </span>
          </div>
        )}

        {shownTags.length > 0 && (
          <div className="flex flex-wrap gap-2 justify-center mb-10">
            <Button
              aria-pressed={activeTag === null}
              variant={activeTag === null ? 'default' : 'outline'}
              size="sm"
              onClick={() => setActiveTag(null)}
            >
              {t('all')}
            </Button>
            {shownTags.map((tag) => (
              <Button
                key={tag.id}
                aria-pressed={activeTag === tag.slug}
                variant={activeTag === tag.slug ? 'default' : 'outline'}
                size="sm"
                onClick={() => setActiveTag(tag.slug)}
              >
                {tagLabel(tag)}
              </Button>
            ))}
          </div>
        )}

        {isLoading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
          </div>
        ) : filtered.length === 0 ? (
          <p className="text-center text-muted-foreground py-16">{t('noPosts')}</p>
        ) : (
          <div className="flex flex-wrap justify-center gap-6">
            {filtered.map((post) => (
              <Link
                key={post.id}
                to={route('blog', language, post.slug)}
                className="group bg-card border border-border rounded-xl overflow-hidden card-shadow flex flex-col hover:border-accent/40 transition-colors w-full md:w-[calc(50%-12px)] lg:w-[calc(33.333%-16px)]"
              >
                <div className="relative">
                  {post.cover_image_url ? (
                    <img
                      loading="lazy"
                      src={post.cover_image_url}
                      alt={post.title}
                      lang={textLang.of(post.lang)}
                      className={`w-full h-44 object-cover ${{ top: 'object-top', center: 'object-center', bottom: 'object-bottom' }[post.cover_focal_point ?? 'center'] ?? 'object-center'}`}
                    />
                  ) : (
                    <div className="w-full h-44 bg-accent/5 flex items-center justify-center">
                      <span className="text-4xl">{post.video_url ? '🎬' : '✍️'}</span>
                    </div>
                  )}
                  {post.video_url && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="w-12 h-12 rounded-full bg-black/50 flex items-center justify-center backdrop-blur-sm group-hover:bg-black/70 transition-colors">
                        <Play className="w-5 h-5 text-white fill-white ml-0.5" />
                      </div>
                    </div>
                  )}
                </div>
                <div className="p-5 flex flex-col flex-1">
                  {post.blog_post_tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mb-3">
                      {post.blog_post_tags.map((t) => t.blog_tags && (
                        <Badge key={t.tag_id} lang={textLang.ofText(t.blog_tags, 'name')} variant="secondary" className="text-xs">
                          {localized(t.blog_tags, 'name', language)}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <h2 lang={textLang.of(post.lang)} className="font-display font-semibold text-lg text-foreground mb-2 group-hover:text-accent transition-colors">
                    {post.title}
                  </h2>
                  {post.excerpt && (
                    <p lang={textLang.of(post.lang)} className="text-muted-foreground text-sm mb-4 flex-1 line-clamp-3">
                      {post.excerpt}
                    </p>
                  )}
                  <div className="flex items-center justify-between mt-auto">
                    <div className="flex items-center gap-2">
                      {post.published_at && (
                        <span className="text-xs text-muted-foreground">
                          {formatDateShort(new Date(post.published_at), language)}
                        </span>
                      )}
                      {post.discord_url && (
                        <span className="flex items-center gap-1 text-xs text-discord" title={t('commentOnDiscord')}>
                          <svg viewBox="0 0 24 24" fill="currentColor" className="w-3 h-3 shrink-0">
                            <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057.102 18.079.114 18.1.133 18.114a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/>
                          </svg>
                          {discordCounts[post.discord_url] != null
                            ? discordCounts[post.discord_url]
                            : 'Discord'}
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-accent flex items-center gap-1 group-hover:gap-2 transition-all">
                      {post.video_url ? t('watchVideo') : t('readMore')} <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** Block version if one is published, otherwise the built-in look. */
export default function Blog() {
  const { t } = useTranslation('blogg');
  const settings = useSiteSettings();
  const { language } = useLanguage();

  return (
    <>
      <Helmet>
        <title>{`${t('title')} — ${siteConfig.owner.name}`}</title>
        <meta name="description" content={t('metaDescription', { owner: siteConfig.owner.name })} />
        {/* Without ?tag=, which only filters the list. */}
        <link rel="canonical" href={`${settings.siteUrl}${route('blog', language)}`} />
      </Helmet>

      <Navbar />

      <SystemPage
        systemKey="blogg"
        native={<PostList />}
        legacy={(
          <>
            <PageHero page="blogg" align="center" />
            <main><PostList /></main>
          </>
        )}
      />

      <Footer />
    </>
  );
}
