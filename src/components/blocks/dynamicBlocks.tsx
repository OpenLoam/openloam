import React, { useContext } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Calendar, MapPin, Play } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { useCurrencyPrefs } from '@/hooks/useCurrencyPrefs';
import { useModules } from '@/hooks/useModules';
import { Badge } from '@/components/ui/badge';
import { CourseCard } from '@/components/CourseCard';
import { fetchCourses } from '@/lib/courses';
import { route } from '@/lib/routes';
import { formatDateShort, localeFor } from '@/lib/formatDate';
import { getNextOccurrences, hasEnded, type RecurringEventFields } from '@/lib/eventOccurrences';
import type { Tone } from '@/lib/blocks/sectionStyle';
import type { BlockRenderProps } from './blocks';
import { BlockPageContext } from './context';
import { localized, withTranslations, type Translations } from '@/lib/contentTranslations';
import { EVENT_COLUMNS } from '@/lib/publicColumns';
import { useTextLang } from '@/hooks/useTextLang';


type ListProps = { heading: string; intro: string; limit: string; linkLabel: string };

const muted = (tone: Tone) => (tone === 'dark' ? 'opacity-80' : 'text-muted-foreground');
const limitOf = (p: ListProps) => Math.min(Math.max(Number(p.limit) || 3, 1), 12);

/** Heading, intro, content and link to the module's page. Empty list ⇒ nothing (or a notice in the editor). */
function ListFrame({ props, tone, href, isEmpty, isLoading, children }: {
  props: ListProps; tone: Tone; href: string; isEmpty: boolean; isLoading: boolean; children: React.ReactNode;
}) {
  const { preview } = useContext(BlockPageContext);
  const { t } = useTranslation('admin');
  if (isLoading) return <div className="min-h-[8rem]" aria-busy="true" />;
  if (isEmpty) {
    // Public: an empty section is hidden (BlockRenderer hides empty sections). In the editor: explain why.
    return preview ? <p className={`text-sm italic ${muted(tone)}`}>{t('pages.preview.emptyList')}</p> : null;
  }
  return (
    <div>
      {(props.heading || props.intro) && (
        <div className="mb-10">
          {props.heading && <h2 className="font-display text-3xl font-semibold mb-2">{props.heading}</h2>}
          {props.intro && <p className={`whitespace-pre-line ${muted(tone)}`}>{props.intro}</p>}
        </div>
      )}
      {children}
      {props.linkLabel.trim() && (
        <div className="mt-8">
          <Link
            to={href}
            className={`inline-flex items-center gap-1 text-sm font-medium px-4 py-2 border transition-colors ${
              tone === 'dark' ? 'border-current hover:bg-white/10' : 'border-border bg-background hover:bg-muted'
            }`}
            style={{ borderRadius: 'var(--btn-radius)' }}
          >
            {props.linkLabel}
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}
    </div>
  );
}

/** Cards in a centred grid, like the start page's old sections. */
const cardGrid = 'flex flex-wrap justify-center gap-6 text-left';
const cardWidth = 'w-full md:w-[calc(50%-12px)] lg:w-[calc(33.333%-16px)]';

/* ─── Services ─── */
type ServiceRow = {
  title: string; title_en: string | null; slug: string; description: string | null; description_en: string | null;
  service_type: string | null; price_cents: number | null; currency: string;
  translations?: Translations; service_categories: { name: string; name_en: string | null; translations?: Translations } | null;
};
export function ServicesBlock({ props, tone }: BlockRenderProps<ListProps & { selection: 'featured' | 'all' }>) {
  const { language } = useLanguage();
  const textLang = useTextLang();
  const { formatPrice } = useCurrencyPrefs();
  const { paymentsAllowed } = useModules();
  const limit = limitOf(props);
  const { data = [], isLoading } = useQuery({
    queryKey: ['block-services', props.selection, limit],
    queryFn: async () => {
      const sel = (column: string) => `title, title_en, slug, description, description_en, service_type, price_cents, currency${column}, service_categories(name, name_en${column})`;
      if (props.selection === 'featured') {
        const { data: featured } = await withTranslations<ServiceRow[]>((column) => supabase.from('services').select(sel(column))
          .eq('is_published', true).eq('show_on_homepage', true).order('sort_order').limit(limit));
        if (featured && featured.length > 0) return featured as unknown as ServiceRow[];
      }
      const { data: all } = await withTranslations((column) => supabase.from('services').select(sel(column))
        .eq('is_published', true).order('sort_order').limit(limit));
      return (all ?? []) as unknown as ServiceRow[];
    },
    staleTime: 60_000,
  });
  const { t } = useTranslation('tjanstsida');
  return (
    <ListFrame props={props} tone={tone} href={route('services', language)} isEmpty={!data.length} isLoading={isLoading}>
      <div className={cardGrid}>
        {data.map((s) => (
          <Link
            key={s.slug}
            to={route('services', language, s.slug)}
            className={`group bg-card text-card-foreground border border-border rounded-xl p-5 card-shadow hover:border-accent/40 transition-colors flex flex-col gap-2 ${cardWidth}`}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 lang={textLang.ofText(s, 'title')} className="font-semibold group-hover:text-accent transition-colors">{localized(s, 'title', language)}</h3>
              {(s.service_categories?.name || s.service_type) && (
                <Badge lang={s.service_categories ? textLang.ofText(s.service_categories, 'name') : undefined} variant="secondary" className="text-xs shrink-0">
                  {(s.service_categories && localized(s.service_categories, 'name', language)) || t(s.service_type === 'coaching' ? 'typeCoaching' : s.service_type === 'workshop' ? 'typeWorkshop' : 'packageBadge')}
                </Badge>
              )}
            </div>
            {(s.description || s.description_en) && (
              <p lang={textLang.ofText(s, 'description')} className="text-muted-foreground text-sm line-clamp-2">{localized(s, 'description', language)}</p>
            )}
            {s.price_cents != null && paymentsAllowed && (
              <p className="text-sm font-medium mt-auto">{formatPrice(s.price_cents, s.currency, language)}</p>
            )}
          </Link>
        ))}
      </div>
    </ListFrame>
  );
}

/* ─── Courses ─── */
export function CoursesBlock({ props, tone }: BlockRenderProps<ListProps>) {
  const { language } = useLanguage();
  const limit = limitOf(props);
  // Same query and cache as the Courses page.
  const { data = [], isLoading } = useQuery({ queryKey: ['courses', language], queryFn: () => fetchCourses(language), staleTime: 60_000 });
  const courses = data.slice(0, limit);
  return (
    <ListFrame props={props} tone={tone} href={route('courses', language)} isEmpty={!courses.length} isLoading={isLoading}>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 text-left">
        {courses.map((c) => <CourseCard key={c.id} course={c} language={language} headingAs="h3" />)}
      </div>
    </ListFrame>
  );
}

/* ─── Blog posts ─── */
type PostRow = {
  title: string; slug: string; cover_image_url: string | null; video_url: string | null; published_at: string | null; lang: string;
  blog_post_tags: { tag_id: string; blog_tags: { name: string; name_en: string | null; translations?: Translations } | null }[] | null;
};
export function BlogPostsBlock({ props, tone }: BlockRenderProps<ListProps & { selection: 'featured' | 'latest' }>) {
  const { language } = useLanguage();
  const textLang = useTextLang();
  const limit = limitOf(props);
  const { data = [], isLoading } = useQuery({
    queryKey: ['block-blog-posts', language, props.selection, limit],
    queryFn: async () => {
      const base = (column: string) => supabase.from('blog_posts')
        .select(`title, slug, cover_image_url, video_url, published_at, lang, blog_post_tags(tag_id, blog_tags(name, name_en${column}))`)
        .eq('is_published', true).order('published_at', { ascending: false }).limit(limit);
      // Featured (show_on_homepage) first in the visitor's language, then regardless of language; then the latest.
      const attempts = props.selection === 'featured'
        ? [(c: string) => base(c).eq('show_on_homepage', true).eq('lang', language), (c: string) => base(c).eq('show_on_homepage', true), (c: string) => base(c).eq('lang', language), base]
        : [(c: string) => base(c).eq('lang', language), base];
      for (const attempt of attempts) {
        const { data } = await withTranslations<PostRow[]>(attempt);
        if (data && data.length > 0) return data as unknown as PostRow[];
      }
      return [] as PostRow[];
    },
    staleTime: 60_000,
  });
  return (
    <ListFrame props={props} tone={tone} href={route('blog', language)} isEmpty={!data.length} isLoading={isLoading}>
      <div className={cardGrid}>
        {data.map((post) => (
          <Link
            key={post.slug}
            to={route('blog', language, post.slug)}
            className={`group bg-card text-card-foreground border border-border rounded-xl overflow-hidden card-shadow flex flex-col hover:border-accent/40 transition-colors ${cardWidth}`}
          >
            <div className="relative">
              {post.cover_image_url ? (
                <img src={post.cover_image_url} alt="" loading="lazy" className="w-full h-36 object-cover" />
              ) : (
                <div className="w-full h-36 bg-accent/5 flex items-center justify-center text-3xl" aria-hidden="true">
                  {post.video_url ? '🎬' : '✍️'}
                </div>
              )}
              {post.video_url && (
                <div className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
                  <div className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center backdrop-blur-sm group-hover:bg-black/70 transition-colors">
                    <Play className="w-4 h-4 text-white fill-white ml-0.5" />
                  </div>
                </div>
              )}
            </div>
            <div className="p-4 flex flex-col flex-1">
              {(post.blog_post_tags?.length ?? 0) > 0 && (
                <div className="flex flex-wrap gap-1 mb-2">
                  {post.blog_post_tags!.map((tag) => tag.blog_tags && (
                    <Badge key={tag.tag_id} lang={textLang.ofText(tag.blog_tags, 'name')} variant="secondary" className="text-xs">{localized(tag.blog_tags, 'name', language)}</Badge>
                  ))}
                </div>
              )}
              <h3 lang={textLang.of(post.lang)} className="font-semibold text-sm mb-1 group-hover:text-accent transition-colors line-clamp-2">{post.title}</h3>
              {post.published_at && (
                <span className="text-xs text-muted-foreground mt-auto pt-2">{formatDateShort(new Date(post.published_at), language)}</span>
              )}
            </div>
          </Link>
        ))}
      </div>
    </ListFrame>
  );
}

/* ─── Events ─── */
type EventRow = RecurringEventFields & {
  id: string; title: string; title_en: string | null; location_name: string | null; location_type: string; translations?: Translations;
};
export function EventsBlock({ props, tone }: BlockRenderProps<ListProps>) {
  const { language } = useLanguage();
  const textLang = useTextLang();
  const limit = limitOf(props);
  const { data = [], isLoading } = useQuery({
    queryKey: ['block-events'],
    queryFn: async () => {
      const { data, error } = await supabase.from('events').select(EVENT_COLUMNS).eq('is_published', true).order('start_time', { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as EventRow[];
    },
    staleTime: 60_000,
  });
  // Next occurrence per event (recurring ones are computed), upcoming first.
  const now = new Date();
  const upcoming = data
    .filter((e) => (e.event_type === 'recurring' ? !hasEnded(e, now) : new Date(e.start_time) >= now))
    .map((e) => ({ e, next: e.event_type === 'recurring' ? getNextOccurrences(e, 1, now)[0] : new Date(e.start_time) }))
    .filter((x): x is { e: EventRow; next: Date } => !!x.next)
    .sort((a, b) => a.next.getTime() - b.next.getTime())
    .slice(0, limit);
  const fmt = new Intl.DateTimeFormat(localeFor(language), {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm',
  });
  const href = route('community', language);
  return (
    <ListFrame props={props} tone={tone} href={href} isEmpty={!upcoming.length} isLoading={isLoading}>
      <ul className="space-y-3 text-left max-w-2xl [.text-center_&]:mx-auto">
        {upcoming.map(({ e, next }) => (
          <li key={e.id}>
            <Link
              to={href}
              className="group flex items-start gap-4 bg-card text-card-foreground border border-border rounded-xl p-4 card-shadow hover:border-accent/40 transition-colors"
            >
              <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center shrink-0">
                <Calendar className="w-5 h-5 text-accent" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 lang={textLang.ofText(e, 'title')} className="font-semibold group-hover:text-accent transition-colors">{localized(e, 'title', language)}</h3>
                <p className="text-sm text-muted-foreground">
                  <time dateTime={next.toISOString()}>{fmt.format(next)}</time>
                  {e.location_name && (
                    <span className="inline-flex items-center gap-1 ml-3"><MapPin className="w-3.5 h-3.5" aria-hidden="true" />{e.location_name}</span>
                  )}
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </ListFrame>
  );
}

/* ─── The page's own content (system pages) ─── */
export function PageContentBlock({ roomBelow }: Partial<BlockRenderProps<unknown>>) {
  const { preview, nativeContent } = useContext(BlockPageContext);
  const { t } = useTranslation('admin');
  if (preview) {
    return (
      <div className="container mx-auto px-4 py-10" style={roomBelow ? { paddingBottom: `calc(2.5rem + ${roomBelow})` } : undefined}>
        <div className="border-2 border-dashed border-border rounded-xl p-8 text-center text-sm text-muted-foreground">
          {t('pages.preview.pageContent')}
        </div>
      </div>
    );
  }
  // The page's own content has no background of its own, so the room can be added around it.
  return roomBelow && nativeContent ? <div style={{ paddingBottom: roomBelow }}>{nativeContent}</div> : <>{nativeContent ?? null}</>;
}
