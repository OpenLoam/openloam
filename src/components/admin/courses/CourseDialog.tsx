import { useState, useEffect } from 'react';
import type { Course } from '@/components/admin/types';
import { MediaLibrary } from '@/components/MediaLibrary';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Check, Loader2, Image as ImageIcon, Target } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { TablesUpdate } from '@/integrations/supabase/types';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { languageName, pageLanguages, type AppLanguage } from '@/lib/languages';
import { TrailerCaptionsField } from '@/components/admin/courses/TrailerCaptionsField';
import { captionsToJson, fetchTrailerCaptions, type TrailerCaptions } from '@/lib/trailerCaptions';
import { toEmbedUrl } from '@/lib/videoEmbed';
import { CERTIFICATE_MODES, parseCertificateMode, type CertificateMode } from '@/lib/certificates/store';

/** Matches no course: asks only whether the site can store captions. */
const NO_COURSE = '00000000-0000-0000-0000-000000000000';

const isVideoFileUrl = (url: string) => !!url.trim() && !toEmbedUrl(url);

function slugify(text: string) {
  return text
    .toLowerCase()
    .replace(/å/g, 'a').replace(/ä/g, 'a').replace(/ö/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function CourseDialog({
  open, onClose, course,
}: {
  open: boolean;
  onClose: () => void;
  course: Course | null;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  // Price and free flag are admin-only (the courses_protect_commerce_columns trigger).
  const { isAdmin } = useAuth();
  const [title, setTitle] = useState(course?.title ?? '');
  const [description, setDescription] = useState(course?.description ?? '');
  const [coverUrl, setCoverUrl] = useState(course?.cover_image_url ?? '');
  const [isFree, setIsFree] = useState(course?.is_free ?? true);
  const [isPublished, setIsPublished] = useState(course?.is_published ?? false);
  // Visible in the public catalogue. An unlisted but published course is reached via link.
  const [listed, setListed] = useState(course?.listed ?? true);
  const [price, setPrice] = useState(course ? (course.price_cents / 100).toString() : '0');
  // Company price excl. tax (empty = the net is calculated from the course price). Admin only.
  const [priceCompany, setPriceCompany] = useState(
    course?.price_company_cents != null ? (course.price_company_cents / 100).toString() : ''
  );
  const [coachingPrice, setCoachingPrice] = useState(
    course ? ((course.coaching_price_cents ?? 0) / 100).toString() : '0'
  );
  const [coachingCalUrl, setCoachingCalUrl] = useState(course?.coaching_cal_url ?? '');
  const [trailerUrl, setTrailerUrl] = useState(course?.trailer_url ?? '');
  const [courseGoalEnabled, setCourseGoalEnabled] = useState<boolean>(course?.course_goal_enabled ?? false);
  const { enabled: enabledLanguages } = useLanguages();
  const { defaultLanguage } = useDefaultLanguage();
  const [language, setLanguage] = useState<AppLanguage>(course?.language ?? defaultLanguage);
  const [certificateMode, setCertificateMode] = useState<CertificateMode>(parseCertificateMode(course?.certificate_mode));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);

  // Undefined until they are changed here, so that nothing is sent when they aren't.
  const [newCaptions, setNewCaptions] = useState<TrailerCaptions | null>();
  const isVideoFile = isVideoFileUrl(trailerUrl);
  const savedTrailer = course?.trailer_url ?? '';
  const { data: savedCaptions } = useQuery({
    queryKey: ['trailer-captions', course?.id ?? NO_COURSE],
    queryFn: () => fetchTrailerCaptions(course?.id ?? NO_COURSE),
    enabled: open && (isVideoFile || isVideoFileUrl(savedTrailer)),
  });
  // Captions belong to one film: another address starts without them, unless a file is chosen for it.
  const captions = newCaptions !== undefined ? newCaptions
    : trailerUrl.trim() === savedTrailer.trim() ? savedCaptions?.captions ?? null : null;
  const captionsChanged = newCaptions !== undefined || (!!savedCaptions?.captions && !captions);

  const { guard, loaded } = useUnsavedForm({
    title, description, coverUrl, isFree, isPublished, listed, price, priceCompany, coachingPrice, coachingCalUrl,
    trailerUrl, newCaptions, courseGoalEnabled, language, certificateMode,
  }, { open });

  // Reset when dialog opens or course changes
  useEffect(() => {
    if (open) {
      setTitle(course?.title ?? '');
      setDescription(course?.description ?? '');
      setCoverUrl(course?.cover_image_url ?? '');
      setIsFree(course?.is_free ?? true);
      setIsPublished(course?.is_published ?? false);
      setListed(course?.listed ?? true);
      setPrice(course ? (course.price_cents / 100).toString() : '0');
      setPriceCompany(course?.price_company_cents != null ? (course.price_company_cents / 100).toString() : '');
      setCoachingPrice(course ? ((course.coaching_price_cents ?? 0) / 100).toString() : '0');
      setCoachingCalUrl(course?.coaching_cal_url ?? '');
      setTrailerUrl(course?.trailer_url ?? '');
      setNewCaptions(undefined);
      setCourseGoalEnabled(course?.course_goal_enabled ?? false);
      setLanguage(course?.language ?? defaultLanguage);
      setCertificateMode(parseCertificateMode(course?.certificate_mode));
      setError('');
      loaded();
    }
  }, [open, course, loaded, defaultLanguage]);

  const handleSave = async () => {
    if (!title.trim()) { setError(t('common.titleRequired')); return; }
    setSaving(true);
    setError('');
    const slug = course?.slug ?? slugify(title);
    // Instructors never send the price fields (the trigger refuses changes to them).
    const commerce: Pick<TablesUpdate<'courses'>, 'is_free' | 'price_cents' | 'price_company_cents' | 'coaching_price_cents'> = isAdmin
      ? {
          is_free: isFree,
          price_cents:          isFree ? 0 : Math.round(parseFloat(price) * 100),
          price_company_cents:  isFree || priceCompany.trim() === '' ? null : Math.round(parseFloat(priceCompany) * 100),
          coaching_price_cents: isFree ? 0 : Math.round(parseFloat(coachingPrice || '0') * 100),
        }
      : {};
    const payload = {
      title: title.trim(),
      slug,
      description: description.trim() || null,
      cover_image_url: coverUrl.trim() || null,
      trailer_url: trailerUrl.trim() || null,
      ...(captionsChanged ? { trailer_captions: captionsToJson(captions) } : {}),
      course_goal_enabled: courseGoalEnabled,
      ...commerce,
      coaching_cal_url:     isFree ? '' : coachingCalUrl.trim(),
      is_published: isPublished,
      // The column may be missing if the migration has not run (Vercel deploys first): only send it
      // when it exists on the course, or when a new course is explicitly meant to be unlisted.
      ...((course ? course.listed !== undefined : !listed) ? { listed } : {}),
      // Same reason as `listed`: the column comes with migration 20261223240000.
      ...((course ? course.certificate_mode !== undefined : certificateMode !== 'off') ? { certificate_mode: certificateMode } : {}),
      language,
      updated_at: new Date().toISOString(),
    };

    let err;
    if (course) {
      ({ error: err } = await supabase.from('courses').update(payload).eq('id', course.id));
    } else if (isAdmin) {
      ({ error: err } = await supabase.from('courses').insert(payload));
    } else {
      // RLS: an instructor's new course must be created unpublished. Publish in a second step.
      const { data: created, error: insErr } = await supabase
        .from('courses').insert({ ...payload, is_published: false }).select('id').single();
      err = insErr;
      if (!err && isPublished && created) {
        ({ error: err } = await supabase.from('courses').update({ is_published: true }).eq('id', created.id));
      }
    }

    setSaving(false);
    if (err) { setError(err.message); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
    queryClient.invalidateQueries({ queryKey: ['courses'] });
    if (captionsChanged) queryClient.invalidateQueries({ queryKey: ['trailer-captions'] });
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={() => guard(onClose)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display">
            {course ? t('courses.edit') : t('courses.newCourse')}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2 overflow-y-auto max-h-[70vh] pr-1">
          {error && (
            <div className="bg-destructive/10 text-destructive text-sm rounded-lg px-4 py-3 border border-destructive/20">
              {error}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="course-title">{t('courseDialog.title')}</Label>
            <Input id="course-title" value={title} onChange={e => setTitle(e.target.value)} placeholder={t('courseDialog.titlePlaceholder')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-description">{t('common.description')}</Label>
            <Textarea id="course-description" value={description} onChange={e => setDescription(e.target.value)} placeholder={t('courseDialog.descriptionPlaceholder')} rows={3} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-cover-url">{t('courseDialog.coverUrl')}</Label>
            <div className="flex gap-2">
              <Input id="course-cover-url" value={coverUrl} onChange={e => setCoverUrl(e.target.value)} placeholder="https://..." />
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
            {coverUrl && (
              <img src={coverUrl} alt={t('common.preview')} className="mt-1 h-24 w-full object-cover rounded-lg border border-border" />
            )}
          </div>
          <MediaLibrary
            open={mediaPickerOpen}
            onClose={() => setMediaPickerOpen(false)}
            onSelect={(url) => { setCoverUrl(url); setMediaPickerOpen(false); }}
          />

          <div className="space-y-1.5">
            <Label htmlFor="course-trailer">{t('courseDialog.trailer')}</Label>
            <Input
              id="course-trailer"
              value={trailerUrl}
              onChange={e => setTrailerUrl(e.target.value)}
              placeholder={t('courseDialog.trailerPlaceholder')}
            />
            <p className="text-xs text-muted-foreground">
              {t('courseDialog.trailerHint')}
            </p>
          </div>
          {/* Hidden while the site's database lacks the column */}
          {isVideoFile && savedCaptions?.available && (
            <TrailerCaptionsField
              value={captions}
              onChange={setNewCaptions}
              languages={pageLanguages(enabledLanguages, [language])}
              defaultLanguage={language}
            />
          )}

          <div className="space-y-1.5">
            <Label htmlFor="course-language">{t('courseDialog.language')}</Label>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger id="course-language">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageLanguages(enabledLanguages, [language]).map((code) => (
                  <SelectItem key={code} value={code} lang={code}>{languageName(code)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{t('courseDialog.languageHint')}</p>
          </div>

          {isAdmin ? (
            <div className="flex items-center justify-between p-4 bg-muted rounded-lg">
              <div>
                <p className="font-medium text-sm">{t('courseDialog.free')}</p>
                <p className="text-xs text-muted-foreground">{t('courseDialog.freeHint')}</p>
              </div>
              <Switch aria-label={t('courseDialog.free')} checked={isFree} onCheckedChange={setIsFree} />
            </div>
          ) : (
            <div className="p-4 bg-muted rounded-lg">
              <p className="font-medium text-sm">
                {isFree
                  ? t('instructor.priceFree')
                  : t('instructor.priceValue', { price: (course?.price_cents ?? 0) / 100, currency: course?.currency ?? 'SEK' })}
              </p>
              <p className="text-xs text-muted-foreground">{t('instructor.priceAdminOnly')}</p>
            </div>
          )}

          {!isFree && (
            <div className="space-y-3">
              {isAdmin && (
              <>
              <div className="space-y-1.5">
                <Label htmlFor="course-price">{t('courseDialog.price')}</Label>
                <Input id="course-price" type="number" value={price} onChange={e => setPrice(e.target.value)} min="0" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="course-price-company">{t('courseDialog.priceCompany')}</Label>
                <Input
                  id="course-price-company"
                  type="number"
                  value={priceCompany}
                  onChange={e => setPriceCompany(e.target.value)}
                  min="0"
                  placeholder={t('courseDialog.priceCompanyPlaceholder')}
                />
                <p className="text-xs text-muted-foreground">{t('courseDialog.priceCompanyHint')}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="course-coaching-price">{t('courseDialog.coachingPrice')}</Label>
                <Input
                  id="course-coaching-price"
                  type="number"
                  value={coachingPrice}
                  onChange={e => setCoachingPrice(e.target.value)}
                  min="0"
                  placeholder={t('courseDialog.coachingPricePlaceholder')}
                />
                <p className="text-xs text-muted-foreground">
                  {t('courseDialog.coachingPriceHint')}
                </p>
              </div>
              </>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="course-coaching-cal">{t('courseDialog.coachingCal')}</Label>
                <Input
                  id="course-coaching-cal"
                  value={coachingCalUrl}
                  onChange={e => setCoachingCalUrl(e.target.value)}
                  placeholder="https://cal.com/..."
                />
                <p className="text-xs text-muted-foreground">
                  {t('courseDialog.coachingCalHint')}
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between p-4 bg-muted rounded-lg">
            <div>
              <p className="font-medium text-sm">{t('common.published')}</p>
              <p className="text-xs text-muted-foreground">{t('courseDialog.publishedHintOn')}</p>
              <p className="text-xs text-muted-foreground">{t('courseDialog.publishedHintOff')}</p>
            </div>
            <Switch checked={isPublished} onCheckedChange={setIsPublished} aria-label={t('common.published')} />
          </div>

          {(!course || course.listed !== undefined) && (
          <div className="flex items-center justify-between p-4 bg-muted rounded-lg">
            <div>
              <p className="font-medium text-sm">{t('courseDialog.listed')}</p>
              <p className="text-xs text-muted-foreground">{t('courseDialog.listedHintOn')}</p>
              <p className="text-xs text-muted-foreground">{t('courseDialog.listedHintOff')}</p>
              {!isPublished && (
                <p className="text-xs text-muted-foreground italic mt-1">{t('courseDialog.listedRequiresPublished')}</p>
              )}
            </div>
            {/* Disabled but keeps its value while unpublished, so the choice survives publishing. */}
            <Switch
              checked={listed}
              onCheckedChange={setListed}
              disabled={!isPublished}
              aria-label={t('courseDialog.listed')}
            />
          </div>
          )}

          <div className="flex items-center justify-between p-4 bg-muted rounded-lg">
            <div>
              <p className="font-medium text-sm flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5 text-accent" />
                {t('courseDialog.goal')}
              </p>
              <p className="text-xs text-muted-foreground">{t('courseDialog.goalHint')}</p>
            </div>
            <Switch aria-label={t('courseDialog.goal')} checked={courseGoalEnabled} onCheckedChange={setCourseGoalEnabled} />
          </div>

          {(!course || course.certificate_mode !== undefined) && (
            <div className="space-y-1.5">
              <Label id="course-certificate">{t('certificates.mode')}</Label>
              <Select value={certificateMode} onValueChange={(v) => setCertificateMode(parseCertificateMode(v))}>
                <SelectTrigger aria-labelledby="course-certificate"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CERTIFICATE_MODES.map((m) => <SelectItem key={m} value={m}>{t(`certificates.modes.${m}`)}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{t(`certificates.modeHints.${certificateMode}`)}</p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => guard(onClose)}>{t('common.cancel')}</Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
            {course ? t('common.save') : t('courseDialog.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
