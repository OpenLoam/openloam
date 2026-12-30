import { ImageMetadataError, stripImageMetadata } from '@/lib/stripImageMetadata';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Download, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { CC_VERSIONS, DEFAULT_CC_VERSION, type CcVersion } from '@/lib/courseExport/cc/constants';
import { downloadBlob, exportCommonCartridge, exportCourse } from '@/lib/courseExport/exporter';
import {
  ImportError, importCourse, type ImportProgress, type ParsedCourseFile,
} from '@/lib/courseExport/importer';
import { useLanguages } from '@/hooks/useLanguages';
import { languageName } from '@/lib/languages';
import { defaultImportLanguage, withCourseLanguage } from '@/lib/courseExport/language';
import { useAuth } from '@/hooks/useAuth';
import { mediaUploadPrefix } from '@/lib/mediaFolders';
import { untilDone } from '@/lib/unsavedChanges';
import { parsePackageFile } from '@/lib/courseExport/packageImport';

type ExportFormat = 'zip' | 'cc';
/** i18n key for a CC version (a dot is the key separator, so `v11`/`v13`). */
const ccKey = (v: CcVersion) => `v${v.replace('.', '')}`;

/** Export a course as .kurs.zip or Common Cartridge (.imscc); runs in the browser. */
export function ExportCourseButton({ courseId, title }: { courseId: string; title: string }) {
  const { t } = useTranslation('admin');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [ccVersion, setCcVersion] = useState<CcVersion>(DEFAULT_CC_VERSION);

  const run = async (format: ExportFormat) => {
    setBusy(format);
    try {
      const res = format === 'cc' ? await exportCommonCartridge(courseId, ccVersion) : await exportCourse(courseId);
      downloadBlob(res.blob, res.filename);
      toast.success(t('courseExport.exported', { title, count: res.assetCount }));
      if (res.keptAsLinks.length > 0) {
        toast.warning(t('courseExport.keptAsLinks', { count: res.keptAsLinks.length }));
      }
      setOpen(false);
    } catch (e) {
      console.error(e);
      toast.error(t('courseExport.exportFailed'));
    } finally {
      setBusy(null);
    }
  };

  const omitted = ['pricing', 'drip', 'coaching', 'webinar', 'reflection', 'discord', 'other'] as const;

  return (
    <>
      <Button aria-label={`${t('courseExport.exportTitle')}: ${title}`} variant="ghost" size="sm" title={t('courseExport.exportTitle')} onClick={() => setOpen(true)}>
        <Download className="w-3.5 h-3.5" />
      </Button>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">{t('courseExport.exportDialogTitle', { title })}</DialogTitle>
            <DialogDescription>{t('courseExport.exportDialogDesc')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2 overflow-y-auto max-h-[60vh] pr-1 text-sm">
            <div className="rounded-md border border-border p-3 space-y-2">
              <p className="font-semibold text-foreground">{t('courseExport.formatZip')}</p>
              <p className="text-muted-foreground">{t('courseExport.formatZipDesc')}</p>
              <Button size="sm" disabled={busy !== null} onClick={() => run('zip')}>
                {busy === 'zip' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
                {t('courseExport.downloadZip')}
              </Button>
            </div>
            <div className="rounded-md border border-border p-3 space-y-2">
              <p className="font-semibold text-foreground">{t('courseExport.formatCc')}</p>
              <p className="text-muted-foreground">{t('courseExport.formatCcDesc')}</p>
              <div className="space-y-1">
                <Label htmlFor="cc-version">{t('courseExport.ccVersionLabel')}</Label>
                <select
                  id="cc-version"
                  value={ccVersion}
                  onChange={(e) => setCcVersion(e.target.value as CcVersion)}
                  disabled={busy !== null}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                >
                  {CC_VERSIONS.map((v) => (
                    <option key={v} value={v}>{t(`courseExport.ccVersion.${ccKey(v)}`)}</option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">{t(`courseExport.ccVersionHint.${ccKey(ccVersion)}`)}</p>
              </div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('courseExport.ccOmittedTitle')}</p>
              <ul className="list-disc pl-5 text-muted-foreground space-y-0.5">
                {omitted.map((k) => <li key={k}>{t(`courseExport.ccOmitted.${k}`)}</li>)}
              </ul>
              <p className="text-xs text-muted-foreground">{t('courseExport.ccReadmeHint')}</p>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run('cc')}>
                {busy === 'cc' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
                {t('courseExport.downloadCc')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Choose file → preview and confirm (price, warnings) → import as an unpublished course. */
export function ImportCourseButton() {
  const { t } = useTranslation('admin');
  const { user, isAdmin } = useAuth();
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [parsed, setParsed] = useState<ParsedCourseFile | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [importing, setImporting] = useState(false);
  const { enabled: enabledLanguages } = useLanguages();
  const [courseLang, setCourseLang] = useState('en');

  /** `[missing]` in a detail is a key in courseExport.detail. */
  const detailText = (detail = '') =>
    detail.replace(/\[(\w+)\]/g, (all, key: string) => t(`courseExport.detail.${key}`, { defaultValue: all }));
  const errorText = (e: unknown) =>
    e instanceof ImportError
      ? t(`courseExport.errors.${e.code}`, { detail: detailText(e.detail), defaultValue: t('courseExport.errors.generic') })
      : t('courseExport.errors.generic');

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReading(true);
    try {
      const p = await parsePackageFile(file);
      setCourseLang(defaultImportLanguage(p, enabledLanguages));
      setParsed(p);
    } catch (err) {
      console.error(err);
      toast.error(errorText(err));
    } finally {
      setReading(false);
    }
  };

  const close = () => {
    if (!importing) setParsed(null);
  };

  const confirm = async () => {
    if (!parsed) return;
    setImporting(true);
    setProgress(null);
    try {
      const res = await untilDone(importCourse(parsed.cartridge ? withCourseLanguage(parsed, courseLang) : parsed, setProgress, mediaUploadPrefix({ isAdmin, userId: user?.id ?? null })));
      await queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
      toast.success(t('courseExport.imported', { title: res.title }));
      if (res.captionsLeftOut) toast.warning(t('courseExport.captionsLeftOut'));
      setParsed(null);
    } catch (err) {
      console.error(err);
      toast.error(err instanceof ImageMetadataError ? t('courseExport.metadataFailed') : t('courseExport.importFailed'));
    } finally {
      setImporting(false);
      setProgress(null);
    }
  };

  const pricing = parsed?.doc.pricing;
  const money = (cents: number) =>
    new Intl.NumberFormat(localeFor(language), { style: 'currency', currency: pricing?.currency ?? 'SEK' }).format(cents / 100);
  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <>
      <input ref={fileRef} type="file" accept=".zip,.imscc,application/zip" className="hidden" onChange={onPick} />
      <Button variant="outline" size="sm" disabled={reading} onClick={() => fileRef.current?.click()}>
        {reading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
        {t('courseExport.import')}
      </Button>

      <Dialog open={!!parsed} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-w-lg">
          {parsed && pricing && (
            <>
              <DialogHeader>
                <DialogTitle className="font-display">{t('courseExport.dialogTitle')}</DialogTitle>
                <DialogDescription>{t('courseExport.dialogDesc')}</DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2 overflow-y-auto max-h-[60vh] pr-1 text-sm">
                <div>
                  <p className="font-semibold text-foreground">{parsed.doc.title}</p>
                  <p className="text-muted-foreground">
                    {t('courseExport.counts', {
                      modules: parsed.counts.modules,
                      lessons: parsed.counts.lessons,
                      assets: parsed.counts.assets,
                    })}
                  </p>
                </div>

                <div className="rounded-md border border-border p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('courseExport.price')}</p>
                  <p className="font-semibold text-foreground">
                    {pricing.isFree ? t('common.free') : money(pricing.priceCents)}
                  </p>
                  {pricing.companyPriceCents != null && !pricing.isFree && (
                    <p className="text-muted-foreground">
                      {t('courseExport.companyPrice', { price: money(pricing.companyPriceCents) })}
                    </p>
                  )}
                  {pricing.coachingPriceCents > 0 && (
                    <p className="text-muted-foreground">
                      {t('courseExport.coachingPrice', { price: money(pricing.coachingPriceCents) })}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground mt-1">{t('courseExport.priceHint')}</p>
                </div>

                {parsed.cartridge && (
                  <div className="space-y-1">
                    <Label htmlFor="cc-course-language">{t('courseExport.language')}</Label>
                    <select
                      id="cc-course-language"
                      value={courseLang}
                      onChange={(e) => setCourseLang(e.target.value)}
                      disabled={importing}
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                    >
                      {enabledLanguages.map((l) => (
                        <option key={l} value={l} lang={l}>{languageName(l)}</option>
                      ))}
                    </select>
                    <p className="text-xs text-muted-foreground">{t('courseExport.languageHint')}</p>
                  </div>
                )}

                <p className="text-muted-foreground">{t('courseExport.willBeDraft')}</p>

                <Warnings parsed={parsed} />
              </div>

              {importing && (
                <div className="space-y-1">
                  <Progress value={pct} />
                  <p className="text-xs text-muted-foreground">
                    {progress ? t(`courseExport.step.${progress.step}`, { done: progress.done, total: progress.total }) : '…'}
                  </p>
                </div>
              )}

              <DialogFooter>
                <Button variant="outline" onClick={close} disabled={importing}>{t('common.cancel')}</Button>
                <Button onClick={confirm} disabled={importing}>
                  {importing && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  {t('courseExport.confirm')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Warnings({ parsed }: { parsed: ParsedCourseFile }) {
  const { t } = useTranslation('admin');
  const items: React.ReactNode[] = [];

  if (parsed.skippedLessons.length > 0) {
    items.push(
      <li key="skipped">
        {t('courseExport.warn.skippedLessons', { count: parsed.skippedLessons.length })}
        <ul className="list-disc pl-5 mt-1">
          {parsed.skippedLessons.map((l, i) => (
            <li key={i}>{l.moduleTitle} › {l.lessonTitle} ({l.type})</li>
          ))}
        </ul>
      </li>,
    );
  }
  if (parsed.unknownKeys.length > 0) {
    items.push(
      <li key="unknown">
        {t('courseExport.warn.unknownKeys', { count: parsed.unknownKeys.length })}
        <span className="block text-xs break-all mt-1">
          {parsed.unknownKeys.slice(0, 8).join(', ')}{parsed.unknownKeys.length > 8 ? ' …' : ''}
        </span>
      </li>,
    );
  }
  if (parsed.missingAssets.length > 0) {
    items.push(<li key="missing">{t('courseExport.warn.missingAssets', { count: parsed.missingAssets.length })}</li>);
  }
  if (parsed.unsupportedAssets.length > 0) {
    items.push(<li key="unsupported">{t('courseExport.warn.unsupportedAssets', { count: parsed.unsupportedAssets.length })}</li>);
  }
  if (parsed.videoHosts.length > 0) {
    items.push(
      <li key="hosts">
        {t('courseExport.warn.videoHosts')}
        <span className="block text-xs mt-1">{parsed.videoHosts.join(', ')}</span>
      </li>,
    );
  }
  if (parsed.cartridge && parsed.cartridge.warnings.length > 0) {
    items.push(
      <li key="cc">
        {t('courseExport.warn.cc.title')}
        <ul className="list-disc pl-5 mt-1 space-y-1">
          {parsed.cartridge.warnings.map((w) => (
            <li key={w.code}>
              {t(`courseExport.warn.cc.${w.code}`, { count: w.count, detail: w.details.join(', ') })}
              {w.details.length > 0 && w.code !== 'untested_version' && (
                <span className="block text-xs break-all mt-0.5">
                  {w.details.join(', ')}{w.count > w.details.length ? ' …' : ''}
                </span>
              )}
            </li>
          ))}
        </ul>
      </li>,
    );
  }
  if (items.length === 0) return null;

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 text-amber-900 p-3">
      <p className="flex items-center gap-2 font-medium mb-1">
        <AlertTriangle className="w-4 h-4" />
        {t('courseExport.warn.title')}
      </p>
      <ul className="list-disc pl-5 space-y-1">{items}</ul>
    </div>
  );
}
