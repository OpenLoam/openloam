import { route } from '@/lib/routes';
import { useCallback, useState, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { extractVimeoId, headerVideoSrc, vimeoPageUrl } from '@/lib/videoEmbed';
import { RichTextEditor } from '@/components/RichTextEditor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge, badgeVariants } from '@/components/ui/badge';
import { DiscordIcon } from '@/components/icons/DiscordIcon';
import { Switch } from '@/components/ui/switch';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { Plus, Edit, Trash2, Loader2, X, Check, Home, Image as ImageIcon, Video, Tag, Bell, Clock, Eye } from 'lucide-react';
import { MediaLibrary } from '@/components/MediaLibrary';
import { BlogExportButton, BlogImportButton } from '@/components/admin/blog/BlogTransfer';
import { ArchivedCommentList, BlogCommentArchiveButton } from '@/components/admin/blog/BlogCommentArchive';
import { BlogRedirectsButton } from '@/components/admin/blog/BlogRedirects';
import { siteConfig } from '@/config/site';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { toast } from 'sonner';
import { languageName, pageLanguages, type AppLanguage } from '@/lib/languages';
import { useLanguages } from '@/hooks/useLanguages';
import { baseLanguage } from '@/lib/contentTranslations';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import enBlogg from '@/i18n/locales/en/blogg.json';
import { contentTexts } from '@/i18n/contentTexts';
import { isTagInLanguage, tagsForPost } from '@/lib/blogTags';
import { AiDraftBadge, AiDraftFilms, AiDraftNotice, AiDraftsFailed } from '@/components/admin/AiDraftMark';
import { AiProposalBadge, AiProposalPanel, AiProposalsFailed } from '@/components/admin/AiProposal';
import { useAiDrafts } from '@/hooks/useAiDrafts';
import { useAiProposal, useAiProposals } from '@/hooks/useAiProposals';
import { deleteAiProposal, isTakenBack, type AiProposal } from '@/lib/aiProposals';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { fetchBlogMarks, isUnreadAiDraft } from '@/lib/aiDrafts';
import { BlogListFilterBar } from '@/components/admin/blog/BlogListFilterBar';
import { countByStatus, filterPosts, NO_BLOG_FILTER, usedTags, type BlogListFilter } from '@/lib/blogListFilter';
import { TagLanguageSelect } from '@/components/admin/blog/TagLanguageSelect';
import { LanguageButtons, NameInEachLanguage } from '@/components/admin/ContentLanguageTabs';
import { translationsPayload, type Translations } from '@/lib/contentTranslations';

type BlogTag = {
  id: string;
  name: string;
  name_en: string | null;
  translations?: Translations;
  slug: string;
  sort_order: number;
  /** NULL = all languages. Missing before migration 20261225180000. */
  lang?: string | null;
};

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
  show_on_homepage: boolean;
  published_at: string | null;
  scheduled_publish_at: string | null;
  scheduled_unpublish_at: string | null;
  created_at: string;
  updated_at?: string | null;
  lang: string;
  /** Missing before migration 20261211120000. */
  byline?: string | null;
  import_source_id?: string | null;
  /** Missing before migration 20261225170000. */
  show_comment_archive?: boolean;
  blog_post_tags: { tag_id: string; blog_tags: { name: string } | null }[];
};

type PostForm = {
  title: string;
  slug: string;
  excerpt: string;
  body: string;
  tag_ids: string[];
  cover_image_url: string;
  cover_focal_point: 'top' | 'center' | 'bottom';
  video_url: string;
  discord_url: string;
  create_discord_thread: boolean;
  send_discord_notif: boolean;
  is_published: boolean;
  show_on_homepage: boolean;
  scheduled_publish_at: string;
  scheduled_unpublish_at: string;
  lang: AppLanguage;
  byline: string;
  show_comment_archive: boolean;
};

function toSlug(str: string): string {
  return str
    .toLowerCase()
    .replace(/å/g, 'a').replace(/ä/g, 'a').replace(/ö/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

const emptyPostForm = (): PostForm => ({
  title: '',
  slug: '',
  excerpt: '',
  body: '',
  tag_ids: [],
  cover_image_url: '',
  cover_focal_point: 'center',
  video_url: '',
  discord_url: '',
  create_discord_thread: false,
  send_discord_notif: false,
  is_published: false,
  show_on_homepage: false,
  scheduled_publish_at: '',
  scheduled_unpublish_at: '',
  lang: 'en',
  byline: '',
  show_comment_archive: true,
});

/** What the site writes on Discord about a post, in the post's language. */
const discordTexts = (lang: AppLanguage) => contentTexts('blogg', enBlogg, lang).discordMessage;

export function BlogTab({ initialEditId }: { initialEditId?: string }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const blogSettings = useSiteSettings();

  // Tags
  const [newTagName, setNewTagName] = useState('');
  const { enabled: enabledLanguages } = useLanguages();
  const { defaultLanguage } = useDefaultLanguage();
  const [newTagLang, setNewTagLang] = useState<string | null>(null);
  const [savingTag, setSavingTag] = useState(false);
  const [deleteTagConfirm, setDeleteTagConfirm] = useState<BlogTag | null>(null);
  const [editingTag, setEditingTag] = useState<BlogTag | null>(null);

  // Posts
  const [listFilter, setListFilter] = useState<BlogListFilter>(NO_BLOG_FILTER);
  const [showDialog, setShowDialog] = useState(false);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const [form, setForm] = useState<PostForm>(emptyPostForm());
  const [saving, setSaving] = useState(false);
  const [fetchingThumb, setFetchingThumb] = useState(false);
  const [deletePostConfirm, setDeletePostConfirm] = useState<Post | null>(null);
  const postForm = useUnsavedForm({ ...form, tag_ids: [...form.tag_ids].sort() }, { open: showDialog });
  const tagForm = useUnsavedForm(editingTag, { open: !!editingTag });
  const [discordNotifResult, setDiscordNotifResult] = useState<{ sent: number; failed: number } | null>(null);

  const { data: tags = [], isLoading: tagsLoading } = useQuery({
    queryKey: ['admin-blog-tags'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('blog_tags')
        .select('*')
        .order('sort_order');
      if (error) throw error;
      return data as BlogTag[];
    },
  });

  const { data: posts = [], isLoading: postsLoading } = useQuery({
    queryKey: ['admin-blog-posts'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('blog_posts')
        .select('*, blog_post_tags(tag_id, blog_tags(name))')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as Post[];
    },
  });

  const { drafts: aiDrafts, failed: aiDraftsFailed } = useAiDrafts('blog');

  const { proposals: aiProposals, failed: aiProposalsFailed } = useAiProposals('blog');
  const proposalsFor = (postId: string) => aiProposals.filter((p) => p.itemId === postId);
  const [appliedProposal, setAppliedProposal] = useState<string | null>(null);
  // While one is loaded in the form it is that one, also when a newer one arrives.
  const waitingProposals = editingPost && showDialog ? proposalsFor(editingPost.id) : [];
  const proposalId = appliedProposal ?? waitingProposals[0]?.id ?? null;
  const { data: proposal, isLoading: proposalLoading, isError: proposalFailed } = useAiProposal('blog', showDialog ? proposalId : null);

  // Every field that it changed is back as it was: the proposal is waiting again, whatever is written after that.
  const takenBack = !!appliedProposal && proposal?.id === appliedProposal && !!editingPost && isTakenBack(proposal, editingPost, form);
  useEffect(() => { if (takenBack) setAppliedProposal(null); }, [takenBack]);

  // Like `byline` below: the language choice is only shown when the column exists.
  const hasTagLangColumn = tags.length === 0 || 'lang' in tags[0];

  // `byline` only exists after migration 20261211120000; `select('*')` shows whether the column exists.
  const hasBylineColumn = posts.length === 0 || 'byline' in posts[0];

  // Only imported posts can have archived comments; undefined before migration 20261225170000.
  const hasCommentArchive = !!editingPost?.import_source_id && editingPost.show_comment_archive !== undefined;

  const postLoaded = postForm.loaded;
  const openEdit = useCallback((post: Post) => {
    setEditingPost(post);
    setAppliedProposal(null);
    setForm({
      title: post.title,
      slug: post.slug,
      excerpt: post.excerpt ?? '',
      body: post.body,
      tag_ids: post.blog_post_tags.map((t) => t.tag_id),
      cover_image_url: post.cover_image_url ?? '',
      cover_focal_point: post.cover_focal_point ?? 'center',
      video_url: post.video_url ?? '',
      discord_url: post.discord_url ?? '',
      create_discord_thread: false,
      send_discord_notif: false,
      is_published: post.is_published,
      show_on_homepage: post.show_on_homepage,
      scheduled_publish_at: post.scheduled_publish_at
        ? new Date(post.scheduled_publish_at).toISOString().slice(0, 16)
        : '',
      scheduled_unpublish_at: post.scheduled_unpublish_at
        ? new Date(post.scheduled_unpublish_at).toISOString().slice(0, 16)
        : '',
      lang: post.lang,
      byline: post.byline ?? '',
      show_comment_archive: post.show_comment_archive ?? true,
    });
    postLoaded();
    setShowDialog(true);
  }, [postLoaded]);

  // Open the edit dialog directly if initialEditId is passed (from ?edit= in the URL)
  const handledInitialEditId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialEditId || postsLoading || handledInitialEditId.current === initialEditId) return;
    const post = posts.find((p) => p.id === initialEditId);
    if (post) {
      handledInitialEditId.current = initialEditId;
      openEdit(post);
    }
  }, [initialEditId, posts, postsLoading, openEdit]);

  /** Names and slugs are unique across all languages (Postgres 23505). */
  function tagSaveError(error: { code?: string; message: string }, name: string, slug?: string): string {
    if (error.code !== '23505') return t('common.saveFailed', { msg: error.message });
    const taken = tags.find((tag) => tag.id !== editingTag?.id && (tag.name === name || tag.slug === slug));
    return t('blog.tagExists', { name: taken?.name ?? name });
  }

  async function addTag() {
    if (!newTagName.trim()) return;
    setSavingTag(true);
    const { error } = await supabase.from('blog_tags').insert({
      name: newTagName.trim(),
      slug: toSlug(newTagName),
      sort_order: tags.length,
      // Left out for all languages, so that it works before the migration has been run.
      ...(newTagLang ? { lang: newTagLang } : {}),
    });
    setSavingTag(false);
    if (error) { toast.error(tagSaveError(error, newTagName.trim(), toSlug(newTagName))); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-blog-tags'] });
    setNewTagName('');
  }

  function startEditTag(tag: BlogTag) {
    setEditingTag(tag);
    tagForm.loaded();
  }

  async function saveEditTag() {
    if (!editingTag || !editingTag.name.trim()) return;
    const { error } = await supabase
      .from('blog_tags')
      .update({
        name: editingTag.name.trim(),
        name_en: editingTag.name_en?.trim() || null,
        // The slug stays: it is in the addresses people link to (?tag=<slug>).
        ...translationsPayload(editingTag.translations, editingTag),
        ...('lang' in editingTag ? { lang: editingTag.lang } : {}),
      })
      .eq('id', editingTag.id);
    if (error) { toast.error(tagSaveError(error, editingTag.name.trim())); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-blog-tags'] });
    queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] });
    setEditingTag(null);
  }

  async function deleteTag(tag: BlogTag) {
    await supabase.from('blog_tags').delete().eq('id', tag.id);
    queryClient.invalidateQueries({ queryKey: ['admin-blog-tags'] });
    queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] });
    setDeleteTagConfirm(null);
  }

  function toggleTag(tagId: string) {
    setForm((f) => ({
      ...f,
      tag_ids: f.tag_ids.includes(tagId)
        ? f.tag_ids.filter((id) => id !== tagId)
        : [...f.tag_ids, tagId],
    }));
  }

  function openNew() {
    setEditingPost(null);
    setAppliedProposal(null);
    setForm({ ...emptyPostForm(), lang: defaultLanguage });
    postForm.loaded();
    setShowDialog(true);
  }

  async function fetchVimeoThumb() {
    const film = vimeoPageUrl(form.video_url);
    if (!film) return;
    setFetchingThumb(true);
    try {
      const res = await fetch(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(film)}&width=640`);
      if (res.ok) {
        const data = await res.json();
        if (data.thumbnail_url) {
          setForm((f) => ({ ...f, cover_image_url: data.thumbnail_url }));
        }
      }
    } catch {
      // nop
    } finally {
      setFetchingThumb(false);
    }
  }

  /** Fills in the form; nothing is saved. */
  function applyProposal(p: AiProposal) {
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    setForm((f) => ({ ...f, title: text(p.content.title), excerpt: text(p.content.excerpt), body: text(p.content.body) }));
    setAppliedProposal(p.id);
  }

  async function handleSave() {
    setSaving(true);
    try {
      const usedProposal = appliedProposal;
      const now = new Date().toISOString();
      const payload = {
        title: form.title,
        slug: form.slug,
        excerpt: form.excerpt || null,
        body: form.body,
        cover_image_url: form.cover_image_url || null,
        cover_focal_point: form.cover_focal_point,
        video_url: form.video_url || null,
        discord_url: form.discord_url || null,
        is_published: form.is_published,
        show_on_homepage: form.show_on_homepage,
        lang: form.lang,
        published_at: form.is_published ? (editingPost?.published_at ?? now) : null,
        scheduled_publish_at: (!form.is_published && form.scheduled_publish_at)
          ? new Date(form.scheduled_publish_at).toISOString()
          : null,
        scheduled_unpublish_at: form.scheduled_unpublish_at
          ? new Date(form.scheduled_unpublish_at).toISOString()
          : null,
        updated_at: now,
        // The column only exists after migration 20261211120000; send it only when it exists.
        ...(hasBylineColumn ? { byline: form.byline.trim() || null } : {}),
        ...(hasCommentArchive ? { show_comment_archive: form.show_comment_archive } : {}),
      };

      let postId: string;

      if (editingPost) {
        const update = supabase.from('blog_posts').update(payload).eq('id', editingPost.id);
        if (editingPost.updated_at && (usedProposal || isUnreadAiDraft(editingPost, await fetchBlogMarks()))) {
          // Never over a version that is newer than the one opened here: the AI assistant may still change its draft,
          // and its proposal was compared with this version.
          const { data, error } = await update.eq('updated_at', editingPost.updated_at).select('id');
          if (error) throw error;
          if (!data?.length) {
            toast.error(t(usedProposal ? 'aiProposals.changedMeanwhile' : 'aiDrafts.changedMeanwhile'), { duration: 15000 });
            queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] });
            return;
          }
        } else {
          const { error } = await update;
          if (error) throw error;
        }
        postId = editingPost.id;
      } else {
        const { data, error } = await supabase
          .from('blog_posts')
          .insert(payload)
          .select('id')
          .single();
        if (error) throw error;
        postId = data.id;
        // The new post must not be hidden by the filter.
        setListFilter(NO_BLOG_FILTER);
      }

      if (usedProposal) {
        await deleteAiProposal(usedProposal).catch((e: Error) => toast.error(t('aiProposals.discardFailed', { message: e.message })));
      }

      // Update tags: remove old ones, insert new ones
      await supabase.from('blog_post_tags').delete().eq('post_id', postId);
      if (form.tag_ids.length > 0) {
        await supabase.from('blog_post_tags').insert(
          form.tag_ids.map((tag_id) => ({ post_id: postId, tag_id })),
        );
      }

      // JWT for the protected /api/discord-* endpoints (requires admin).
      const { data: { session: discordSession } } = await supabase.auth.getSession();
      const discordAuthHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${discordSession?.access_token ?? ''}`,
      };

      // Create a Discord thread if chosen and no thread exists from before
      if (form.create_discord_thread && !form.discord_url) {
        try {
          const r = await fetch('/api/discord-post', {
            method: 'POST',
            headers: discordAuthHeaders,
            body: JSON.stringify({
              title: form.title,
              excerpt: form.excerpt || undefined,
              slug: form.slug,
              lang: form.lang,
              cover_image_url: form.cover_image_url || undefined,
              thread_name: discordTexts(form.lang).thread.replace('{{title}}', () => form.title),
            }),
          });
          if (!r.ok) {
            const data = await r.json().catch(() => null) as
              { error?: string; details?: string } | null;
            throw new Error(data?.error === 'integration_not_configured'
              ? t('blog.discordNotConfigured')
              : `${r.status} ${data?.details ?? data?.error ?? r.statusText}`.slice(0, 300));
          }
          const { url } = await r.json() as { url: string };
          // The thread now exists in Discord – if the link is not saved it becomes orphaned.
          const { error: urlError } = await supabase
            .from('blog_posts')
            .update({ discord_url: url })
            .eq('id', postId);
          if (urlError) throw new Error(t('blog.discordUrlNotSaved', { url, message: urlError.message }));
        } catch (discordErr) {
          console.error('Could not create the Discord thread:', discordErr);
          toast.error(t('blog.discordThreadFailed', {
            message: discordErr instanceof Error ? discordErr.message : String(discordErr),
          }), { duration: 15000 });
        }
      }

      queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] });
      queryClient.invalidateQueries({ queryKey: ['admin-blog-list'] });
      queryClient.invalidateQueries({ queryKey: ['index-blog-posts'] });

      // Send Discord DMs to subscribers if chosen
      if (form.send_discord_notif && form.is_published) {
        try {
          // Fetch all users with discord_user_id
          const { data: profilesWithDiscord } = await supabase
            .from('profiles')
            .select('discord_user_id')
            .not('discord_user_id', 'is', null);

          if (profilesWithDiscord && profilesWithDiscord.length > 0) {
            // Fetch preferences: nyheter + discord_opted_in = true
            const { data: optedIn } = await supabase
              .from('email_preferences')
              .select('user_id')
              .eq('category', 'nyheter')
              .eq('discord_opted_in', false);

            const optedOutUserIds = new Set((optedIn ?? []).map((p: { user_id: string }) => p.user_id));
            const discordIds = (profilesWithDiscord as { discord_user_id: string }[])
              .map(p => p.discord_user_id)
              .filter(id => !optedOutUserIds.has(id));

            if (discordIds.length > 0) {
              // Fetch the updated discord_url if a thread was just created
              const { data: freshPost } = await supabase
                .from('blog_posts')
                .select('discord_url')
                .eq('id', postId)
                .maybeSingle();

              const notifRes = await fetch('/api/discord-notify', {
                method: 'POST',
                headers: discordAuthHeaders,
                body: JSON.stringify({
                  discord_user_ids: discordIds,
                  title: form.title,
                  body: form.excerpt || form.title,
                  url: `${siteConfig.url}${route('blog', form.lang, form.slug)}`,
                  discord_thread_url: freshPost?.discord_url ?? form.discord_url ?? undefined,
                  type: 'blog',
                  labels: discordTexts(form.lang),
                }),
              });
              if (notifRes.ok) {
                const result = await notifRes.json() as { sent: number; failed: number };
                setDiscordNotifResult(result);
              }
            }
          }
        } catch (notifErr) {
          console.error('Discord notification failed:', notifErr);
        }
      }

      setShowDialog(false);
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeletePost(post: Post) {
    await supabase.from('blog_posts').delete().eq('id', post.id);
    queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] });
    queryClient.invalidateQueries({ queryKey: ['index-blog-posts'] });
    setDeletePostConfirm(null);
  }

  /** A draft that nobody may have read is opened instead: the editor publishes exactly what it shows. */
  async function openIfUnread(post: Post): Promise<boolean> {
    if (post.is_published || !isUnreadAiDraft(post, await fetchBlogMarks())) return false;
    toast.info(t('aiDrafts.readFirst'));
    openEdit(post);
    return true;
  }

  async function togglePublished(post: Post) {
    if (await openIfUnread(post)) return;
    const now = new Date().toISOString();
    await supabase
      .from('blog_posts')
      .update({
        is_published: !post.is_published,
        // Imported drafts keep the original date when they are published.
        published_at: !post.is_published ? (post.published_at ?? now) : null,
      })
      .eq('id', post.id);
    queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] });
  }

  async function toggleHomepage(post: Post) {
    // The change would count as a person's, and the draft as read.
    if (await openIfUnread(post)) return;
    await supabase
      .from('blog_posts')
      .update({ show_on_homepage: !post.show_on_homepage })
      .eq('id', post.id);
    queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] });
    queryClient.invalidateQueries({ queryKey: ['index-blog-posts'] });
  }

  const postTags = tagsForPost(tags, form.lang, form.tag_ids);

  const filterTags = usedTags(tags, posts);
  // A tag that has been deleted, or that no post has any longer, does not hide the whole list.
  const activeFilter = { ...listFilter, tagId: filterTags.some((tag) => tag.id === listFilter.tagId) ? listFilter.tagId : null };
  const shownPosts = filterPosts(posts, activeFilter, aiDrafts);

  return (
    <div className="space-y-8">
      {/* Tag management */}
      <div className="bg-card border border-border rounded-xl p-5">
        <h2 className="font-semibold text-foreground mb-4">{t('blog.tags')}</h2>
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Input
            aria-label={t('blog.newTag', { language: languageName(baseLanguage(enabledLanguages)) })}
            value={newTagName}
            onChange={(e) => setNewTagName(e.target.value)}
            placeholder={t('blog.newTag', { language: languageName(baseLanguage(enabledLanguages)) })}
            onKeyDown={(e) => e.key === 'Enter' && addTag()}
            className="max-w-xs"
          />
          {hasTagLangColumn && <TagLanguageSelect id="new-tag-lang" value={newTagLang} onChange={setNewTagLang} hideLabel />}
          <Button size="sm" onClick={addTag} disabled={savingTag || !newTagName.trim()}>
            {savingTag ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {t('common.add')}
          </Button>
        </div>
        {tagsLoading ? (
          <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
        ) : tags.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('blog.noTags')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {tags.map((tag) => (
              <div key={tag.id} className="flex items-center gap-1">
                <Badge variant="secondary" className="text-xs">
                  {tag.name}{tag.name_en && <span className="text-muted-foreground ml-1">/ {tag.name_en}</span>}
                  {tag.lang && <span className="text-muted-foreground ml-1">({languageName(tag.lang)})</span>}
                </Badge>
                <button
                  aria-label={`${t('blog.editTag')}: ${tag.name}`}
                  onClick={() => startEditTag(tag)}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                  title={t('blog.editTag')}
                >
                  <Edit className="w-3 h-3" />
                </button>
                <button
                  aria-label={`${t('blog.removeTag')}: ${tag.name}`}
                  onClick={() => setDeleteTagConfirm(tag)}
                  className="text-muted-foreground hover:text-destructive transition-colors"
                  title={t('blog.removeTag')}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Post management */}
      <div>
        <div className="flex flex-wrap justify-end gap-2 mb-4">
          <BlogImportButton />
          <BlogExportButton />
          <BlogRedirectsButton />
          <BlogCommentArchiveButton />
          <Button onClick={openNew} size="sm">
            <Plus className="w-4 h-4 mr-2" />
            {t('blog.newPost')}
          </Button>
        </div>

        <AiDraftsFailed failed={aiDraftsFailed} />
        <AiProposalsFailed failed={aiProposalsFailed} />
        {postsLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
          </div>
        ) : posts.length === 0 ? (
          <p className="text-muted-foreground text-sm text-center py-8">
            {t('blog.none')}
          </p>
        ) : (
          <div className="space-y-3">
            <BlogListFilterBar
              value={activeFilter}
              onChange={setListFilter}
              counts={countByStatus(posts, activeFilter.tagId, aiDrafts)}
              tags={filterTags}
              shown={shownPosts.length}
              total={posts.length}
              hasAiDrafts={posts.some((p) => !p.is_published && aiDrafts[p.id])}
            />
            {shownPosts.length === 0 && (
              <div className="text-center py-8 space-y-3">
                <p className="text-muted-foreground text-sm">{t('blog.filter.none')}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setListFilter(NO_BLOG_FILTER)}>{t('blog.filter.reset')}</Button>
              </div>
            )}
            {shownPosts.map((post) => (
              <div
                key={post.id}
                className="bg-card border border-border rounded-xl px-5 py-4 flex items-center gap-4"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" title={languageName(post.lang)}>{post.lang.toUpperCase()}</Badge>
                    <span className="font-semibold text-foreground truncate">{post.title}</span>
                    {post.blog_post_tags.map((t) => t.blog_tags && (
                      <Badge key={t.tag_id} variant="secondary" className="text-xs shrink-0">
                        {t.blog_tags.name}
                      </Badge>
                    ))}
                    {post.is_published ? (
                      <Badge className="bg-accent/10 text-accent border-0 text-xs shrink-0">{t('common.published')}</Badge>
                    ) : post.scheduled_publish_at && new Date(post.scheduled_publish_at) > new Date() ? (
                      <Badge variant="outline" className="text-xs shrink-0 text-amber-800 dark:text-amber-400 border-amber-300 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(post.scheduled_publish_at).toLocaleString(localeFor(language), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-xs shrink-0 text-muted-foreground">{t('common.draft')}</Badge>
                    )}
                    {!post.is_published && <AiDraftBadge draft={aiDrafts[post.id]} />}
                    <AiProposalBadge count={proposalsFor(post.id).length} />
                    {post.is_published && post.scheduled_unpublish_at && new Date(post.scheduled_unpublish_at) > new Date() && (
                      <Badge variant="outline" className="text-xs shrink-0 text-muted-foreground flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {t('services.unpublishShort')} {new Date(post.scheduled_unpublish_at).toLocaleString(localeFor(language), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </Badge>
                    )}
                    {post.video_url && (
                      <Badge variant="secondary" className="text-xs shrink-0 flex items-center gap-1">
                        <Video className="w-3 h-3" />{t('common.video')}
                      </Badge>
                    )}
                    {post.show_on_homepage && (
                      <Badge variant="secondary" className="text-xs shrink-0 flex items-center gap-1">
                        <Home className="w-3 h-3" />{t('pageContent.sections.index')}
                      </Badge>
                    )}
                    {post.discord_url && (
                      <a
                        href={post.discord_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={t('blog.openDiscordThread')}
                        className={badgeVariants({ variant: 'secondary', className: 'text-xs shrink-0 gap-1' })}
                      >
                        <DiscordIcon className="w-3 h-3 text-discord" />Discord
                      </a>
                    )}
                  </div>
                  {post.published_at && (
                    <span className="text-xs text-muted-foreground">
                      {new Date(post.published_at).toLocaleDateString(localeFor(language))}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    aria-label={`${post.show_on_homepage ? t('services.removeFromHome') : t('services.showOnHome')}: ${post.title}`}
                    variant="ghost"
                    size="sm"
                    onClick={() => toggleHomepage(post)}
                    title={post.show_on_homepage ? t('services.removeFromHome') : t('services.showOnHome')}
                    className={`h-8 w-8 p-0 ${post.show_on_homepage ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    <Home className="w-4 h-4" />
                  </Button>
                  <Button
                    asChild
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                  >
                    <a
                      href={route('blog', language, post.slug)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t('blog.preview')}
                      aria-label={t('blog.preview')}
                    >
                      <Eye className="w-4 h-4" />
                    </a>
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => togglePublished(post)}>
                    {post.is_published ? t('services.unpublish') : t('services.publish')}
                  </Button>
                  <Button aria-label={`${t('blog.editPost')}: ${post.title}`} title={t('blog.editPost')} variant="ghost" size="sm" onClick={() => openEdit(post)}>
                    <Edit className="w-4 h-4" />
                  </Button>
                  <Button
                    aria-label={`${t('blog.deletePost')}: ${post.title}`} title={t('blog.deletePost')}
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setDeletePostConfirm(post)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Skapa/redigera-dialog */}
      <Dialog open={showDialog} onOpenChange={(open) => { if (!open) postForm.guard(() => setShowDialog(false)); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingPost ? t('blog.editPost') : t('blog.newPost')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {editingPost && !editingPost.is_published && <AiDraftNotice draft={aiDrafts[editingPost.id]} />}
            {editingPost && !editingPost.is_published && (aiDrafts[editingPost.id] || aiDraftsFailed) && <AiDraftFilms films={[form.video_url]} />}

            {editingPost && proposalId && (
              <AiProposalPanel
                key={proposalId} kind="blog" proposal={proposal} isLoading={proposalLoading} isError={proposalFailed} waiting={waitingProposals.length}
                current={{ title: editingPost.title, excerpt: editingPost.excerpt, body: editingPost.body }}
                dirty={postForm.dirty} saving={saving} applied={!!appliedProposal} onApply={applyProposal} onDiscarded={() => {}}
              >
                {proposal && (
                  <details>
                    <summary className="text-sm cursor-pointer">{t('aiProposals.previewText')}</summary>
                    <div
                      className="prose dark:prose-invert prose-stone max-w-none mt-2 max-h-96 overflow-auto rounded border border-border bg-background p-3 text-foreground"
                      dangerouslySetInnerHTML={{ __html: renderSafeHtml(typeof proposal.content.body === 'string' ? proposal.content.body : '') }}
                    />
                  </details>
                )}
              </AiProposalPanel>
            )}

            {/* Language choice */}
            <div className="space-y-1.5">
              <Label id="blog-language">{t('blog.language')}</Label>
              <LanguageButtons languages={pageLanguages(enabledLanguages, [form.lang])} value={form.lang} labelledBy="blog-language"
                onChange={(lang) => setForm((f) => ({ ...f, lang }))} />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label htmlFor="blog-title">{t('blog.title')}</Label>
                <Input
                  id="blog-title"
                  value={form.title}
                  onChange={(e) => {
                    const title = e.target.value;
                    setForm((f) => ({
                      ...f,
                      title,
                      slug: editingPost ? f.slug : toSlug(title),
                    }));
                  }}
                  placeholder={t('blog.titlePlaceholder')}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="blog-slug">{t('common.slug')}</Label>
                <Input
                  id="blog-slug"
                  value={form.slug}
                  onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                  placeholder={t('blog.slugPlaceholder')}
                />
              </div>
            </div>

            {hasBylineColumn && (
              <div className="space-y-1">
                <Label htmlFor="blog-byline">{t('blog.byline')}</Label>
                <Input
                  id="blog-byline"
                  value={form.byline}
                  maxLength={120}
                  onChange={(e) => setForm((f) => ({ ...f, byline: e.target.value }))}
                  placeholder={t('blog.bylinePlaceholder', { name: blogSettings.ownerName })}
                />
                <p className="text-xs text-muted-foreground">{t('blog.bylineHint')}</p>
              </div>
            )}

            {/* Tags — multi-select */}
            {postTags.length > 0 && (
              <div className="space-y-2">
                <Label id="blog-tags" className="flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5" />
                  {t('blog.tags')}
                </Label>
                <div role="group" aria-labelledby="blog-tags" className="flex flex-wrap gap-2">
                  {postTags.map((tag) => {
                    const selected = form.tag_ids.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleTag(tag.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                          selected
                            ? 'bg-accent text-accent-foreground border-accent'
                            : 'bg-background text-muted-foreground border-border hover:border-accent/50'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3" />}
                        {tag.name}
                        {!isTagInLanguage(tag, form.lang) && ` (${languageName(tag.lang!)})`}
                      </button>
                    );
                  })}
                </div>
                {postTags.some((tag) => !isTagInLanguage(tag, form.lang)) && (
                  <p className="text-xs text-muted-foreground">{t('blog.tagOtherLanguage')}</p>
                )}
              </div>
            )}

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="blog-excerpt">{t('blog.excerpt')}</Label>
                <span className={`text-xs tabular-nums ${
                  form.excerpt.length > 100
                    ? form.excerpt.length >= 120 ? 'text-destructive font-semibold' : 'text-amber-800 dark:text-amber-400'
                    : 'text-muted-foreground'
                }`}>
                  {t('blog.charsLeft', { count: 120 - form.excerpt.length })}
                </span>
              </div>
              <Textarea
                id="blog-excerpt"
                value={form.excerpt}
                onChange={(e) => setForm((f) => ({ ...f, excerpt: e.target.value.slice(0, 120) }))}
                rows={2}
                placeholder={t('blog.excerptPlaceholder')}
                maxLength={120}
              />
            </div>

            <div className="space-y-1">
              <Label id="blog-content">{t('lesson.content')}</Label>
              <RichTextEditor
                linkLanguage={form.lang}
                labelledBy="blog-content"
                content={form.body}
                onChange={(val) => setForm((f) => ({ ...f, body: val }))}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="blog-video-url">{t('blog.videoUrl')}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="blog-video-url"
                  value={form.video_url}
                  onChange={(e) => setForm((f) => ({ ...f, video_url: e.target.value }))}
                  placeholder="https://vimeo.com/123456789"
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={fetchVimeoThumb}
                  disabled={fetchingThumb || !extractVimeoId(form.video_url)}
                  title={t('blog.fetchThumbTitle')}
                >
                  {fetchingThumb ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Video className="w-4 h-4" />
                  )}
                  <span className="ml-1.5 text-xs">{t('blog.fetchThumb')}</span>
                </Button>
              </div>
              {form.video_url && !headerVideoSrc(form.video_url) && (
                /\.(jpe?g|png|gif|webp|avif|svg)(\?.*)?$/i.test(form.video_url.trim()) ? (
                  <div className="flex items-center gap-2 text-xs text-destructive">
                    <span>{t('blog.looksLikeImage')}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      onClick={() => setForm((f) => ({ ...f, cover_image_url: f.video_url.trim(), video_url: '' }))}
                    >
                      {t('blog.moveToCover')}
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-destructive">{t('blog.invalidVideo')}</p>
                )
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor={form.discord_url ? 'blog-discord-url' : 'create-discord'}>Discord</Label>
              {form.discord_url ? (
                <div className="flex items-center gap-2">
                  <Input
                    id="blog-discord-url"
                    value={form.discord_url}
                    onChange={(e) => setForm((f) => ({ ...f, discord_url: e.target.value }))}
                    placeholder="https://discord.com/channels/…"
                    className="flex-1"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-destructive shrink-0"
                    onClick={() => setForm((f) => ({ ...f, discord_url: '' }))}
                  >
                    {t('common.remove')}
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Switch
                    id="create-discord"
                    checked={form.create_discord_thread}
                    onCheckedChange={(v) => setForm((f) => ({ ...f, create_discord_thread: v }))}
                  />
                  <label htmlFor="create-discord" className="text-sm cursor-pointer select-none">
                    {t('blog.createDiscordThread')}
                  </label>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {form.discord_url
                  ? t('blog.discordExisting')
                  : t('blog.discordWillCreate')}
              </p>
            </div>

            <div className="space-y-1">
              <Label htmlFor="blog-cover">{t('services.cover')}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="blog-cover"
                  value={form.cover_image_url}
                  onChange={(e) => setForm((f) => ({ ...f, cover_image_url: e.target.value }))}
                  placeholder={t('services.coverPlaceholder')}
                  className="flex-1"
                />
                <Button
                  aria-label={t('common.pickFromMedia')}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0 px-2.5"
                  onClick={() => setMediaPickerOpen(true)}
                  title={t('common.pickFromMedia')}
                >
                  <ImageIcon className="w-4 h-4" />
                </Button>
              </div>
              {form.cover_image_url && (
                <>
                  <img
                    src={form.cover_image_url}
                    alt={t('common.preview')}
                    className={`mt-1 h-24 w-full object-cover rounded-lg border border-border ${{ top: 'object-top', center: 'object-center', bottom: 'object-bottom' }[form.cover_focal_point] ?? 'object-center'}`}
                  />
                  <div role="group" aria-labelledby="blog-focal-point" className="flex items-center gap-1 mt-1.5">
                    <span id="blog-focal-point" className="text-xs text-muted-foreground mr-1">{t('blog.focalPoint')}</span>
                    {(['top', 'center', 'bottom'] as const).map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        aria-pressed={form.cover_focal_point === fp}
                        onClick={() => setForm((f) => ({ ...f, cover_focal_point: fp }))}
                        className={`px-2.5 py-0.5 rounded text-xs border transition-colors ${
                          form.cover_focal_point === fp
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'border-border text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {t(`blog.focal.${fp}`)}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <Switch
                  id="blog-published"
                  checked={form.is_published}
                  onCheckedChange={(v) => setForm((f) => ({
                    ...f,
                    is_published: v,
                    // Clear the scheduled publishing time if publishing manually
                    scheduled_publish_at: v ? '' : f.scheduled_publish_at,
                  }))}
                />
                <Label htmlFor="blog-published">{t('common.published')}</Label>
              </div>

              {/* Schedule publishing (only when not published) */}
              {!form.is_published && (
                <div className="space-y-1 pl-1">
                  <Label htmlFor="blog-schedule-publish" className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    {t('blog.schedulePublish')}
                  </Label>
                  <input
                    id="blog-schedule-publish"
                    type="datetime-local"
                    value={form.scheduled_publish_at}
                    onChange={e => setForm(f => ({ ...f, scheduled_publish_at: e.target.value }))}
                    className="w-full text-sm rounded-md border border-input bg-background px-3 py-1.5 text-foreground"
                  />
                </div>
              )}

              {/* Schedule unpublishing (always available) */}
              <div className="space-y-1 pl-1">
                <Label htmlFor="blog-schedule-unpublish" className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  {t('blog.scheduleUnpublish')}
                </Label>
                <input
                  id="blog-schedule-unpublish"
                  type="datetime-local"
                  value={form.scheduled_unpublish_at}
                  onChange={e => setForm(f => ({ ...f, scheduled_unpublish_at: e.target.value }))}
                  className="w-full text-sm rounded-md border border-input bg-background px-3 py-1.5 text-foreground"
                />
              </div>

              <div className="flex items-center gap-3 pt-1">
                <Switch
                  id="blog-show-on-home"
                  checked={form.show_on_homepage}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, show_on_homepage: v }))}
                />
                <Label htmlFor="blog-show-on-home">{t('services.showOnHome')}</Label>
              </div>
              {hasCommentArchive && editingPost && (
                <div className="space-y-2 pt-2 border-t border-border">
                  <div className="flex items-center gap-3">
                    <Switch
                      id="blog-comment-archive"
                      checked={form.show_comment_archive}
                      onCheckedChange={(v) => setForm((f) => ({ ...f, show_comment_archive: v }))}
                    />
                    <div>
                      <Label htmlFor="blog-comment-archive">{t('blog.commentArchive.postLabel')}</Label>
                      <p className="text-xs text-muted-foreground mt-0.5">{t('blog.commentArchive.postHint')}</p>
                    </div>
                  </div>
                  <ArchivedCommentList postId={editingPost.id} />
                </div>
              )}
              {form.is_published && (
                <div className="flex items-center gap-3 pt-2 border-t border-border">
                  <Switch
                    id="blog-discord-notify"
                    checked={form.send_discord_notif}
                    onCheckedChange={(v) => setForm((f) => ({ ...f, send_discord_notif: v }))}
                  />
                  <div>
                    <Label htmlFor="blog-discord-notify" className="flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-discord" />
                      {t('blog.discordNotify')}
                    </Label>
                    <p className="text-xs text-muted-foreground mt-0.5">{t('blog.discordNotifyHint', { bot: blogSettings.discordBotName })}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => postForm.guard(() => setShowDialog(false))}>
              {t('common.cancel')}
            </Button>
            <Button onClick={handleSave} disabled={saving || !form.title || !form.slug || !form.body}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mediabibliotek-picker */}
      <MediaLibrary
        open={mediaPickerOpen}
        onClose={() => setMediaPickerOpen(false)}
        onSelect={(url) => {
          setForm((f) => ({ ...f, cover_image_url: url }));
          setMediaPickerOpen(false);
        }}
      />

      {/* Edit tag dialog */}
      <Dialog open={!!editingTag} onOpenChange={(open) => { if (!open) tagForm.guard(() => setEditingTag(null)); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('blog.editTag')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {editingTag && <NameInEachLanguage id="tag-name" value={editingTag} onChange={(value) => setEditingTag(value)} onEnter={saveEditTag} />}
            {editingTag && 'lang' in editingTag && (
              <TagLanguageSelect id="tag-lang" value={editingTag.lang ?? null} onChange={(lang) => setEditingTag({ ...editingTag, lang })} />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => tagForm.guard(() => setEditingTag(null))}>{t('common.cancel')}</Button>
            <Button onClick={saveEditTag} disabled={!editingTag?.name.trim()}>{t('common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation, tag */}
      <Dialog open={!!deleteTagConfirm} onOpenChange={(open) => { if (!open) setDeleteTagConfirm(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              {t('blog.deleteTag')}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t('blog.confirmDeleteTag')} <strong>{deleteTagConfirm?.name}</strong>?{' '}
            {t('blog.confirmDeleteTagHint')}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTagConfirm(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" onClick={() => deleteTagConfirm && deleteTag(deleteTagConfirm)}>
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation, post */}
      <Dialog open={!!deletePostConfirm} onOpenChange={(open) => { if (!open) setDeletePostConfirm(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              {t('blog.deletePost')}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t('users.confirmDeletePrefix')} <strong>{deletePostConfirm?.title}</strong>? {t('common.cannotUndo')}
            {deletePostConfirm && proposalsFor(deletePostConfirm.id).length > 0 && ` ${t('aiProposals.deletedToo')}`}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletePostConfirm(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" onClick={() => deletePostConfirm && handleDeletePost(deletePostConfirm)}>
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
