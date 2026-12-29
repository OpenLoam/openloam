import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Download, FileArchive, FileText, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useLanguage } from '@/hooks/useLanguage';
import { untilDone } from '@/lib/unsavedChanges';
import { downloadBlob } from '@/lib/courseExport/exporter';
import { ZipError } from '@/lib/courseExport/zip';
import { exportBlogMarkdown, exportBlogWxr, type BlogExportFormat } from '@/lib/blogExport/exporter';
import { indexUploadsZip, type UploadsIndex } from '@/lib/blogExport/images';
import {
  fetchExistingPosts, hasCommentArchive, importBlog, planBlogImport, type BlogImportPlan, type BlogImportProgress, type ExistingPosts,
} from '@/lib/blogExport/importer';
import { parseWxrFile, WxrError, type ParsedWxr, type WxrWarningCode } from '@/lib/blogExport/wxrImport';
import { COMMENT_ARCHIVE_QUERY_KEY } from '@/lib/blogCommentArchive';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { siteTextsIn } from '@/lib/siteName';
import { languageName, type AppLanguage } from '@/lib/languages';

const NOT_INCLUDED = ['discord', 'homepage', 'focalPoint', 'unpublish', 'comments'] as const;

/** Export the whole blog as WXR (WordPress) or a Markdown zip. */
export function BlogExportButton() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const settings = useSiteSettings();
  const { defaultLanguage } = useDefaultLanguage();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<BlogExportFormat | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const run = async (format: BlogExportFormat) => {
    setBusy(format);
    setProgress(null);
    try {
      if (format === 'wxr') {
        const res = await exportBlogWxr({
          siteTitle: siteTextsIn(settings, defaultLanguage).siteName,
          siteUrl: settings.siteUrl,
          authorName: settings.ownerName,
          readerName: t('blog.commentArchive.role.reader'),
          language: defaultLanguage,
        });
        downloadBlob(res.blob, res.filename);
        toast.success(t('blog.transfer.exported', { count: res.count }));
      } else {
        const res = await exportBlogMarkdown({
          readme: {
            title: t('blog.transfer.readme.title'),
            intro: t('blog.transfer.readme.intro'),
            notIncludedHeading: t('blog.transfer.notIncludedTitle'),
            notIncluded: NOT_INCLUDED.map((k) => t(`blog.transfer.notIncluded.${k}`)),
            keptAsLinksHeading: t('blog.transfer.readme.keptAsLinks'),
          },
          onProgress: (done, total) => setProgress({ done, total }),
        });
        downloadBlob(res.blob, res.filename);
        toast.success(t('blog.transfer.exportedMarkdown', { count: res.count, images: res.assetCount }));
        if (res.keptAsLinks.length > 0) toast.warning(t('blog.transfer.keptAsLinks', { count: res.keptAsLinks.length }));
      }
      setOpen(false);
    } catch (e) {
      console.error(e);
      toast.error(t('blog.transfer.exportFailed'));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Download className="w-4 h-4 mr-2" />
        {t('blog.transfer.export')}
      </Button>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">{t('blog.transfer.exportTitle')}</DialogTitle>
            <DialogDescription>{t('blog.transfer.exportDesc')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2 overflow-y-auto max-h-[60vh] pr-1 text-sm">
            <div className="rounded-md border border-border p-3 space-y-2">
              <p className="font-semibold text-foreground">{t('blog.transfer.formatWxr')}</p>
              <p className="text-muted-foreground">{t('blog.transfer.formatWxrDesc')}</p>
              <Button size="sm" disabled={busy !== null} onClick={() => run('wxr')}>
                {busy === 'wxr' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}
                {t('blog.transfer.downloadWxr')}
              </Button>
            </div>
            <div className="rounded-md border border-border p-3 space-y-2">
              <p className="font-semibold text-foreground">{t('blog.transfer.formatMarkdown')}</p>
              <p className="text-muted-foreground">{t('blog.transfer.formatMarkdownDesc')}</p>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run('markdown')}>
                {busy === 'markdown' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileArchive className="w-4 h-4 mr-2" />}
                {t('blog.transfer.downloadMarkdown')}
              </Button>
              {busy === 'markdown' && progress && progress.total > 0 && <Progress value={pct} />}
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('blog.transfer.notIncludedTitle')}</p>
              <ul className="list-disc pl-5 text-muted-foreground space-y-0.5 mt-1">
                {NOT_INCLUDED.map((k) => <li key={k}>{t(`blog.transfer.notIncluded.${k}`)}</li>)}
              </ul>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function readBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => { // older environments (e.g. jsdom)
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(file);
  });
}

const SELECT_CLASS = 'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm';

/**
 * Import posts from a WordPress export (WXR), with an optional zip with the `uploads` folder
 * for the images. Preview before import; everything becomes drafts by default.
 */
export function BlogImportButton() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const settings = useSiteSettings();
  const wxrRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState<'wxr' | 'zip' | null>(null);
  const [parsed, setParsed] = useState<ParsedWxr | null>(null);
  const [fileName, setFileName] = useState('');
  const [uploads, setUploads] = useState<UploadsIndex | null>(null);
  const [zipName, setZipName] = useState('');
  const [existing, setExisting] = useState<ExistingPosts>({ posts: [], hasImportColumns: true });
  const [commentsSaved, setCommentsSaved] = useState(true);
  const { enabled: enabledLanguages } = useLanguages();
  const { defaultLanguage } = useDefaultLanguage();
  const [lang, setLang] = useState<AppLanguage>(defaultLanguage);
  const [keepStatus, setKeepStatus] = useState(false);
  const [fetchRemote, setFetchRemote] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<BlogImportProgress | null>(null);

  const plan = useMemo(() => (parsed ? planBlogImport(parsed, existing.posts, uploads) : null), [parsed, existing, uploads]);

  const reset = () => {
    setParsed(null);
    setFileName('');
    setUploads(null);
    setZipName('');
    setKeepStatus(false);
    setProgress(null);
  };

  const onPickWxr = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReading('wxr');
    try {
      const [p, ex] = await Promise.all([parseWxrFile(file), fetchExistingPosts()]);
      setCommentsSaved(!p.posts.some((post) => post.comments.length > 0) || (await hasCommentArchive()));
      setParsed(p);
      setExisting(ex);
      setFileName(file.name);
    } catch (err) {
      console.error(err);
      const code = err instanceof WxrError ? err.code : 'generic';
      toast.error(t(`blog.transfer.errors.${code}`, { defaultValue: t('blog.transfer.errors.generic') }));
    } finally {
      setReading(null);
    }
  };

  const onPickZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReading('zip');
    try {
      setUploads(indexUploadsZip(new Uint8Array(await readBytes(file))));
      setZipName(file.name);
    } catch (err) {
      console.error(err);
      const code = err instanceof ZipError ? err.code : 'generic';
      toast.error(t(`blog.transfer.zipErrors.${code}`, { defaultValue: t('blog.transfer.zipErrors.generic') }));
    } finally {
      setReading(null);
    }
  };

  const confirm = async () => {
    if (!parsed) return;
    setImporting(true);
    setProgress(null);
    try {
      const res = await untilDone(importBlog(parsed, {
        lang,
        keepStatus,
        uploads,
        fetchRemote,
        ownerName: settings.ownerName,
        onProgress: setProgress,
      }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-blog-tags'] }),
      ]);
      toast.success(t('blog.transfer.imported', { count: res.imported }));
      if (res.imagesRemoved.length > 0) toast.warning(t('blog.transfer.imagesRemoved', { count: res.imagesRemoved.length }));
      if (res.redirectsCreated > 0) toast.success(t('blog.transfer.redirectsCreated', { count: res.redirectsCreated }));
      if (res.commentsImported > 0) toast.success(t('blog.transfer.commentsImported', { count: res.commentsImported }));
      if (res.commentsUnavailable) toast.warning(t('blog.transfer.commentsUnavailable'));
      if (res.redirectsUnavailable) toast.warning(t('blog.transfer.redirectsUnavailable'));
      if (res.tagsInOtherLanguage.length > 0) {
        const names = res.tagsInOtherLanguage;
        toast.warning(t('blog.transfer.tagsInOtherLanguage', {
          count: names.length,
          tags: `${names.slice(0, 6).join(', ')}${names.length > 6 ? ' …' : ''}`,
        }), { duration: 15000 });
      }
      if (res.remoteFetchUnavailable) toast.warning(t('blog.transfer.fetchRemoteUnavailable'));
      await queryClient.invalidateQueries({ queryKey: ['blog-redirects'] });
      await queryClient.invalidateQueries({ queryKey: COMMENT_ARCHIVE_QUERY_KEY });
      reset();
      setOpen(false);
    } catch (err) {
      console.error(err);
      toast.error(t('blog.transfer.importFailed'));
    } finally {
      setImporting(false);
      setProgress(null);
    }
  };

  const commentCount = useMemo(() => (plan?.posts ?? []).reduce((n, p) => n + p.post.comments.length, 0), [plan]);

  const imageCounts = useMemo(() => {
    const c = { media: 0, uploads: 0, missing: 0 };
    for (const s of plan?.images.values() ?? []) c[s.kind]++;
    return c;
  }, [plan]);

  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <>
      <input ref={wxrRef} type="file" accept=".xml,application/xml,text/xml" className="hidden" onChange={onPickWxr} />
      <input ref={zipRef} type="file" accept=".zip,application/zip" className="hidden" onChange={onPickZip} />
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Upload className="w-4 h-4 mr-2" />
        {t('blog.transfer.import')}
      </Button>

      <Dialog open={open} onOpenChange={(o) => { if (!importing) { setOpen(o); if (!o) reset(); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">{t('blog.transfer.importTitle')}</DialogTitle>
            <DialogDescription>{t('blog.transfer.importDesc')}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 overflow-y-auto max-h-[60vh] pr-1 text-sm">
            <div role="group" aria-labelledby="blog-import-wxr" className="space-y-1">
              <p id="blog-import-wxr" className="text-sm font-medium leading-none">{t('blog.transfer.wxrFile')}</p>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={reading !== null || importing} onClick={() => wxrRef.current?.click()}>
                  {reading === 'wxr' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}
                  {t('blog.transfer.chooseFile')}
                </Button>
                <span className="text-muted-foreground truncate">{fileName || t('blog.transfer.noFile')}</span>
              </div>
              <p className="text-xs text-muted-foreground">{t('blog.transfer.wxrHint')}</p>
            </div>

            {parsed && plan && (
              <>
                <div className="rounded-md border border-border p-3 space-y-1">
                  {parsed.siteTitle && <p className="font-semibold text-foreground">{parsed.siteTitle}</p>}
                  <p>{t('blog.transfer.preview.posts', { count: plan.posts.length })}</p>
                  {commentCount > 0 && commentsSaved && (
                    <p>{t('blog.transfer.preview.comments', { count: commentCount })}</p>
                  )}
                  {parsed.commentsSkipped > 0 && (
                    <p className="text-muted-foreground">{t('blog.transfer.preview.commentsSkipped', { count: parsed.commentsSkipped })}</p>
                  )}
                  {plan.alreadyImported.length > 0 && (
                    <p className="text-muted-foreground">{t('blog.transfer.preview.alreadyImported', { count: plan.alreadyImported.length })}</p>
                  )}
                  {parsed.pagesSkipped > 0 && (
                    <p className="text-muted-foreground">{t('blog.transfer.preview.pagesSkipped', { count: parsed.pagesSkipped })}</p>
                  )}
                  {parsed.otherSkipped > 0 && (
                    <p className="text-muted-foreground">{t('blog.transfer.preview.otherSkipped', { count: parsed.otherSkipped })}</p>
                  )}
                  {plan.posts.length > 0 && (
                    <p className="text-xs text-muted-foreground pt-1">
                      {t('blog.transfer.preview.examples')}: {plan.posts.slice(0, 3).map((p) => p.post.title).join(' · ')}
                      {plan.posts.length > 3 ? ' …' : ''}
                    </p>
                  )}
                </div>

                <div role="group" aria-labelledby="blog-import-uploads" className="space-y-1">
                  <p id="blog-import-uploads" className="text-sm font-medium leading-none">{t('blog.transfer.uploadsZip')}</p>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" disabled={reading !== null || importing} onClick={() => zipRef.current?.click()}>
                      {reading === 'zip' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileArchive className="w-4 h-4 mr-2" />}
                      {t('blog.transfer.chooseFile')}
                    </Button>
                    <span className="text-muted-foreground truncate">{zipName || t('blog.transfer.noFile')}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{t('blog.transfer.uploadsHint')}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('blog.transfer.preview.images', {
                      total: plan.images.size,
                      uploads: imageCounts.uploads,
                      media: imageCounts.media,
                      missing: imageCounts.missing,
                    })}
                  </p>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="blog-import-lang">{t('blog.transfer.language')}</Label>
                  <select
                    id="blog-import-lang"
                    value={lang}
                    onChange={(e) => setLang(e.target.value)}
                    disabled={importing}
                    className={SELECT_CLASS}
                  >
                    {enabledLanguages.map((code) => <option key={code} value={code} lang={code}>{languageName(code)}</option>)}
                  </select>
                </div>

                <div className="flex items-start gap-2">
                  <Checkbox
                    id="blog-import-keep-status"
                    checked={keepStatus}
                    onCheckedChange={(v) => setKeepStatus(v === true)}
                    disabled={importing}
                  />
                  <div className="space-y-0.5">
                    <Label htmlFor="blog-import-keep-status">{t('blog.transfer.keepStatus')}</Label>
                    <p className="text-xs text-muted-foreground">{t('blog.transfer.keepStatusHint')}</p>
                  </div>
                </div>

                {imageCounts.missing > 0 && (
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="blog-import-fetch-remote"
                      checked={fetchRemote}
                      onCheckedChange={(v) => setFetchRemote(v === true)}
                      disabled={importing}
                    />
                    <div className="space-y-0.5">
                      <Label htmlFor="blog-import-fetch-remote">{t('blog.transfer.fetchRemote')}</Label>
                      <p className="text-xs text-muted-foreground">{t('blog.transfer.fetchRemoteHint')}</p>
                    </div>
                  </div>
                )}

                <ImportWarnings
                  parsed={parsed}
                  plan={plan}
                  slugChanges={plan.slugChanges.length}
                  missingImages={imageCounts.missing}
                  bylinesSaved={existing.hasImportColumns}
                  commentsSaved={commentsSaved}
                />
              </>
            )}
          </div>

          {importing && (
            <div className="space-y-1">
              <Progress value={pct} />
              <p className="text-xs text-muted-foreground">
                {progress ? t(`blog.transfer.step.${progress.step}`, { done: progress.done, total: progress.total }) : '…'}
              </p>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => { setOpen(false); reset(); }} disabled={importing}>
              {t('common.cancel')}
            </Button>
            <Button onClick={confirm} disabled={importing || !plan || plan.posts.length === 0}>
              {importing && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {t('blog.transfer.confirm', { count: plan?.posts.length ?? 0 })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ImportWarnings({
  parsed,
  plan,
  slugChanges,
  missingImages,
  bylinesSaved,
  commentsSaved,
}: {
  parsed: ParsedWxr;
  plan: BlogImportPlan;
  slugChanges: number;
  missingImages: number;
  bylinesSaved: boolean;
  commentsSaved: boolean;
}) {
  const { t } = useTranslation('admin');
  const grouped = new Map<WxrWarningCode, string[]>();
  for (const w of parsed.warnings) {
    const list = grouped.get(w.code) ?? [];
    const label = [w.post, w.code === 'shortcode_removed' ? w.detail && `[${w.detail}]` : null].filter(Boolean).join(' ');
    if (label) list.push(label);
    grouped.set(w.code, list);
  }
  const items: React.ReactNode[] = [];
  // Posts with a password in WordPress are all named: the admin has to decide about each one. Those that are
  // already here are skipped, and an earlier import may have made them public.
  for (const [code, posts] of [
    ['password_post', plan.posts.map((p) => p.post)],
    ['password_existing', plan.alreadyImported],
  ] as const) {
    const titles = posts.filter((p) => p.passwordProtected).map((p) => p.title);
    if (titles.length === 0) continue;
    items.push(
      <li key={code}>
        {t(`blog.transfer.warn.${code}`, { count: titles.length })}
        <span className="block text-xs break-all mt-0.5">{titles.join(', ')}</span>
      </li>,
    );
  }
  for (const [code, details] of grouped) {
    const count = code === 'multiple_authors' ? parsed.authorCount : Math.max(details.length, 1);
    items.push(
      <li key={code}>
        {t(`blog.transfer.warn.${code}`, { count })}
        {details.length > 0 && (
          <span className="block text-xs break-all mt-0.5">
            {details.slice(0, 6).join(', ')}{details.length > 6 ? ' …' : ''}
          </span>
        )}
      </li>,
    );
  }
  if (slugChanges > 0) items.push(<li key="slugs">{t('blog.transfer.warn.slug_changed', { count: slugChanges })}</li>);
  if (missingImages > 0) items.push(<li key="images">{t('blog.transfer.warn.images_missing', { count: missingImages })}</li>);
  if (!bylinesSaved) items.push(<li key="db">{t('blog.transfer.warn.db_outdated')}</li>);
  if (!commentsSaved) items.push(<li key="comments">{t('blog.transfer.warn.comments_unavailable')}</li>);
  if (items.length === 0) return null;
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 text-amber-900 p-3">
      <p className="flex items-center gap-2 font-medium mb-1">
        <AlertTriangle className="w-4 h-4" />
        {t('blog.transfer.warn.title')}
      </p>
      <ul className="list-disc pl-5 space-y-1">{items}</ul>
    </div>
  );
}
