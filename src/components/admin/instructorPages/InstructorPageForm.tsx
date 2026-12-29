import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, ExternalLink, ImagePlus, Loader2, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { LanguageButtons } from '@/components/admin/ContentLanguageTabs';
import { InstructorPhoto } from '@/components/instructors/InstructorPhoto';
import { InstructorProfileView } from '@/components/instructors/InstructorProfileView';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useLanguage } from '@/hooks/useLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { SLUG_RE, slugify } from '@/lib/blocks/paths';
import { useMyCourseIds } from '@/lib/instructorScope';
import {
  deleteOwnInstructorPage, INSTRUCTOR_PAGE_KEYS, MAX_INSTRUCTOR_BIO, MAX_INSTRUCTOR_NAME, MAX_INSTRUCTOR_SLUG, MAX_SOCIAL_LINKS,
  OWN_INSTRUCTOR_PAGE_KEY, instructorPhotoUrl, instructorTextColumns, instructorTexts, normalizeWebUrl, removeInstructorPhotos, uploadInstructorPhoto, type InstructorPageRow,
} from '@/lib/instructorPages';
import { isMissingColumnError } from '@/lib/emailHistory';
import { languageName } from '@/lib/languages';
import { imageUploadErrorKey } from '@/lib/prepareImage';
import { route } from '@/lib/routes';
import type { OwnPage } from './InstructorPagesTab';

const slugFrom = (name: string) => slugify(name).slice(0, MAX_INSTRUCTOR_SLUG).replace(/-+$/, '');
const formValues = (page: InstructorPageRow | null, name: string, language: string) => ({
  name: page?.display_name ?? name.slice(0, MAX_INSTRUCTOR_NAME),
  slug: page?.slug ?? slugFrom(name),
  texts: page ? instructorTexts(page) : {},
  /** The language that was written first. Visitors without a text in their own language see that one. */
  lang: page?.language ?? language,
  /** The saved path, empty for no photo, or the name of a chosen file that is not uploaded yet. */
  photo: page?.photo_path ?? '',
  website: page?.website_url ?? '',
  links: page?.social_links ?? [],
  /** What the instructor has chosen, or null while the switch has not been changed: an admin can turn the page off meanwhile. */
  isPublic: null as boolean | null,
});

/** The instructor's own page: written, previewed and turned on here. Nothing is uploaded or shown before Save. */
export function InstructorPageForm({ userId, page, name }: { userId: string; page: InstructorPageRow | null; name: string }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { enabled: languages } = useLanguages();
  const queryClient = useQueryClient();
  const { data: courseIds = [] } = useMyCourseIds(true);
  const [form, setForm] = useState(() => formValues(page, name, language));
  /** The language being written in, or null until one is chosen. */
  const [tab, setTab] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const { loaded } = useUnsavedForm(form);
  const set = (change: Partial<typeof form>) => { setForm((f) => ({ ...f, ...change })); setError(null); };

  const [fileUrl, setFileUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setFileUrl(null); return; }
    const url = URL.createObjectURL(file);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const photoUrl = file ? fileUrl : instructorPhotoUrl(form.photo || null);

  // The address follows the name until the page has been saved once.
  const setName = (value: string) => set({ name: value, ...(!page && form.slug === slugFrom(form.name) && { slug: slugFrom(value) }) });

  // The languages the site offers, and any other that already has a text.
  const textLanguages = [...new Set([...languages, ...Object.keys(form.texts)])];
  const writing = tab && textLanguages.includes(tab) ? tab : textLanguages.includes(form.lang) ? form.lang : textLanguages[0];
  const columns = instructorTextColumns(form.texts, form.lang);

  const savedPublic = page?.is_public ?? false;

  /** The row as it is now in the database, at once, and then everything that shows it. */
  const refresh = (now: InstructorPageRow | null) => {
    queryClient.setQueryData<OwnPage>([...OWN_INSTRUCTOR_PAGE_KEY, userId], (own) => own && { ...own, page: now });
    return Promise.all(INSTRUCTOR_PAGE_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  };

  const website = form.website.trim() ? normalizeWebUrl(form.website) : null;
  const typedLinks = form.links.filter((l) => l.trim());
  const links = typedLinks.map(normalizeWebUrl).filter((l) => l !== null);

  const problem = () => {
    if (!form.name.trim()) return t('instructorPage.errorName');
    if (!SLUG_RE.test(form.slug)) return t('instructorPage.errorSlug');
    if ((form.website.trim() && !website) || links.length !== typedLinks.length) return t('instructorPage.errorLink');
    return null;
  };

  const save = async () => {
    const invalid = problem();
    if (invalid) { setError(invalid); return; }
    setBusy(true);
    setError(null);
    let uploaded: string | null = null;
    try {
      if (file) {
        try { uploaded = await uploadInstructorPhoto(userId, file); }
        catch (e) { setError(t(imageUploadErrorKey(e, file), { name: file.name })); return; }
      }
      const photo = uploaded ?? form.photo;
      const row = {
        slug: form.slug, display_name: form.name.trim(), bio: columns.bio, language: columns.language,
        // Left out when there is nothing to save and the row lacks the column: saving works before the migration.
        ...((Object.keys(columns.bio_translations).length > 0 || (page && 'bio_translations' in page)) && { bio_translations: columns.bio_translations }),
        photo_path: photo || null, website_url: website, social_links: links,
        ...(form.isPublic !== null && { is_public: form.isPublic }),
      };
      // Not an upsert: that would need the right to change the owner.
      const { data, error: saveError } = page
        ? await supabase.from('instructor_pages').update(row).eq('user_id', userId).select('*')
        : await supabase.from('instructor_pages').insert({ ...row, user_id: userId }).select('*');
      if (saveError || !data?.length) {
        if (uploaded) await removeInstructorPhotos(userId, page?.photo_path);
        setError(saveError?.code === '23505' ? t('instructorPage.errorSlugTaken') : isMissingColumnError(saveError) ? t('instructorPage.dbOutdated') : t('common.saveFailed', { msg: saveError?.message ?? t('common.unknownError') }));
        return;
      }
      setForm({ ...form, name: row.display_name, texts: { ...columns.bio_translations, ...(row.bio && { [row.language]: row.bio }) }, lang: row.language, photo, website: website ?? '', links, isPublic: null });
      setFile(null);
      loaded();
      toast.success(t(data[0].is_public ? 'instructorPage.savedOn' : 'instructorPage.savedOff'));
      await refresh(data[0]);
      await removeInstructorPhotos(userId, photo || null);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteOwnInstructorPage(userId);
      setForm(formValues(null, name, language));
      setFile(null);
      loaded();
      toast.success(t('instructorPage.deleted'));
      await refresh(null);
    } catch {
      setError(t('instructorPage.deleteFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="bg-card border border-border rounded-xl card-shadow p-6 space-y-6">
        <div>
          <h2 className="font-semibold text-foreground mb-0.5">{t('instructorPage.title')}</h2>
          <p className="text-sm text-muted-foreground">{t('instructorPage.intro')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <InstructorPhoto src={photoUrl} className="w-20 h-20" />
          <input ref={fileInput} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = '';
              if (chosen) { setFile(chosen); set({ photo: `${chosen.name} ${chosen.size} ${chosen.lastModified}` }); }
            }} />
          <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
            <ImagePlus className="w-4 h-4 mr-2" aria-hidden="true" />{t(form.photo ? 'instructorPage.photoReplace' : 'instructorPage.photoAdd')}
          </Button>
          {form.photo && (
            <Button type="button" variant="ghost" size="sm" onClick={() => { setFile(null); set({ photo: '' }); }}>
              <X className="w-4 h-4 mr-2" aria-hidden="true" />{t('instructorPage.photoRemove')}
            </Button>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="instructor-name">{t('instructorPage.name')}</Label>
            <Input id="instructor-name" value={form.name} maxLength={MAX_INSTRUCTOR_NAME} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="instructor-slug">{t('instructorPage.slug')}</Label>
            <Input id="instructor-slug" value={form.slug} maxLength={MAX_INSTRUCTOR_SLUG} aria-describedby="instructor-slug-hint"
              onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/\s+/g, '-') })} />
            <p id="instructor-slug-hint" className="text-xs text-muted-foreground break-all">
              {window.location.origin}{route('instructors', writing, form.slug)}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="instructor-bio">{t('instructorPage.bio')}</Label>
          {textLanguages.length > 1 && (
            <div>
              <LanguageButtons languages={textLanguages} value={writing} onChange={setTab} label={t('contentLanguages.label')} />
            </div>
          )}
          <Textarea id="instructor-bio" rows={6} lang={writing} value={form.texts[writing] ?? ''} maxLength={MAX_INSTRUCTOR_BIO}
            aria-describedby={textLanguages.length > 1 ? 'instructor-bio-hint' : undefined}
            onChange={(e) => set({ texts: { ...form.texts, [writing]: e.target.value } })} />
          {textLanguages.length > 1 && (
            <p id="instructor-bio-hint" className="text-xs text-muted-foreground">
              {t('instructorPage.bioLanguages', { language: languageName(columns.language) })}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="instructor-website">{t('instructorPage.website')}</Label>
          <Input id="instructor-website" type="url" inputMode="url" value={form.website} placeholder="https://" onChange={(e) => set({ website: e.target.value })} />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('instructorPage.links')}</legend>
          <p className="text-xs text-muted-foreground">{t('instructorPage.linksHint', { max: MAX_SOCIAL_LINKS })}</p>
          {form.links.map((link, i) => (
            <div key={i} className="flex gap-2">
              <Input type="url" inputMode="url" value={link} placeholder="https://" aria-label={t('instructorPage.linkNumber', { number: i + 1 })}
                onChange={(e) => set({ links: form.links.map((l, j) => (j === i ? e.target.value : l)) })} />
              <Button type="button" variant="ghost" size="icon" aria-label={t('instructorPage.linkRemove', { number: i + 1 })}
                onClick={() => set({ links: form.links.filter((_, j) => j !== i) })}>
                <X className="w-4 h-4" aria-hidden="true" />
              </Button>
            </div>
          ))}
          {form.links.length < MAX_SOCIAL_LINKS && (
            <Button type="button" variant="outline" size="sm" onClick={() => set({ links: [...form.links, ''] })}>
              <Plus className="w-4 h-4 mr-2" aria-hidden="true" />{t('instructorPage.linkAdd')}
            </Button>
          )}
        </fieldset>

        <div className="flex items-start gap-3 rounded-lg border border-border p-4">
          <Switch id="instructor-public" checked={form.isPublic ?? savedPublic}
            onCheckedChange={(on) => set({ isPublic: on === savedPublic ? null : on })} aria-describedby="instructor-public-hint" />
          <div>
            <Label htmlFor="instructor-public">{t('instructorPage.public')}</Label>
            <p id="instructor-public-hint" className="text-sm text-muted-foreground mt-1">{t('instructorPage.publicHint')}</p>
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => void save()} disabled={busy}>
            {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}{t('common.save')}
          </Button>
          {page?.is_public && (
            <Button asChild variant="outline">
              <a href={route('instructors', language, page.slug)} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="w-4 h-4 mr-2" aria-hidden="true" />{t('instructorPage.open')}
              </a>
            </Button>
          )}
          {page && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy}>
                  <Trash2 className="w-4 h-4 mr-2" aria-hidden="true" />{t('instructorPage.delete')}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('instructorPage.deleteTitle')}</AlertDialogTitle>
                  <AlertDialogDescription>{t('instructorPage.deleteDesc')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void remove()}>{t('instructorPage.delete')}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </section>

      <section aria-labelledby="instructor-preview" className="space-y-3">
        <h2 id="instructor-preview" className="font-semibold text-foreground">{t('instructorPage.preview')}</h2>
        <p className="text-sm text-muted-foreground">{t('instructorPage.previewHint')}</p>
        <div className="bg-background border border-border rounded-xl p-6">
          <InstructorProfileView
            headingAs="h3"
            textLanguage={writing}
            profile={{ display_name: form.name, ...columns, website_url: website, social_links: links }}
            photoUrl={photoUrl}
            courseIds={courseIds}
          />
        </div>
      </section>
    </div>
  );
}
