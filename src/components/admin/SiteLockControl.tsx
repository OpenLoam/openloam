import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Copy, Loader2, Lock, LockOpen, Plus, Trash2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { useSiteLock, SITE_LOCK_QUERY_KEY } from '@/hooks/useSiteLock';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DEFAULT_SITE_LOCK, SITE_LOCK_KEY, generatePreviewToken, hashToken, isPreviewActive, type SiteLock,
} from '@/lib/siteLock';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';

// Validity in days (0 = indefinitely); labels in the admin namespace, siteLock.validity.<v>
const VALIDITY_OPTS = ['1', '7', '30', '0'] as const;

/**
 * Central button in the admin panel's header: shows whether the site is open/closed and
 * opens a dialog for locked mode, the temporary start page's text and
 * preview links.
 */
export function SiteLockControl() {
  const { t } = useTranslation('admin');
  const { t: tCommon } = useTranslation('common');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const { lock: loaded } = useSiteLock();
  const lock = loaded ?? DEFAULT_SITE_LOCK;
  // Shown while the text is null. Never saved: it would fix the site to the admin's language.
  const standard = { title: tCommon('siteLock.defaultTitle'), message: tCommon('siteLock.defaultMessage') };
  const edited = (key: 'title' | 'message', value: string) => (lock[key] === null && value === standard[key] ? null : value);
  const { siteUrl } = useSiteSettings();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(lock.title);
  const [message, setMessage] = useState(lock.message);
  const [newLabel, setNewLabel] = useState('');
  const [validity, setValidity] = useState<string>('7');
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const createdRef = useRef<HTMLDivElement>(null);

  // Reset only when the dialog opens — not when the data is updated after a
  // save, otherwise the newly created link disappears immediately.
  useEffect(() => {
    if (open) { setTitle(lock.title); setMessage(lock.message); setCreatedUrl(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The first time the data arrives (the dialog can be opened before then).
  useEffect(() => {
    if (loaded) { setTitle(lock.title); setMessage(lock.message); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded === null]);

  const save = async (next: SiteLock, successMsg?: string) => {
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: SITE_LOCK_KEY, value: JSON.stringify(next), updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return false; }
    queryClient.setQueryData(SITE_LOCK_QUERY_KEY, next);
    queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    if (successMsg) toast.success(successMsg);
    return true;
  };

  const toggle = (enabled: boolean) =>
    save({ ...lock, title, message, enabled }, enabled
      ? t('siteLock.closedToast')
      : t('siteLock.openedToast'));

  // Preview links use the address admin is on (also works on Vercel previews).
  const origin = typeof window !== 'undefined' ? window.location.origin : siteUrl;

  const createLink = async () => {
    const token = generatePreviewToken();
    const days = Number(validity);
    const link = {
      id: crypto.randomUUID(),
      label: newLabel.trim() || t('siteLock.defaultLinkLabel'),
      hash: await hashToken(token),
      createdAt: new Date().toISOString(),
      expiresAt: days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null,
    };
    if (await save({ ...lock, previews: [...lock.previews, link] })) {
      setCreatedUrl(`${origin}/forhandsvisning/${token}`);
      setCopied(false);
      setNewLabel('');
    }
  };

  const removeLink = (id: string) =>
    save({ ...lock, previews: lock.previews.filter((p) => p.id !== id) }, t('siteLock.linkRemoved'));

  const copy = async () => {
    if (!createdUrl) return;
    await navigator.clipboard.writeText(createdUrl);
    setCopied(true);
  };

  // Show the new link without admin having to scroll.
  useEffect(() => {
    if (createdUrl) createdRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [createdUrl]);

  const textDirty = title !== lock.title || message !== lock.message;
  const guard = useUnsavedGuard(open && loaded !== null && textDirty);
  const close = () => guard(() => { setTitle(lock.title); setMessage(lock.message); setOpen(false); });

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
          lock.enabled
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-400 hover:bg-amber-500/20'
            : 'border-border bg-card text-muted-foreground hover:text-foreground'
        }`}
      >
        {lock.enabled ? <Lock className="w-3.5 h-3.5" /> : <LockOpen className="w-3.5 h-3.5" />}
        {lock.enabled ? t('siteLock.closed') : t('siteLock.open')}
      </button>

      <Dialog open={open} onOpenChange={(o) => { if (o) setOpen(true); else close(); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('siteLock.dialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('siteLock.dialogDesc')}
            </DialogDescription>
          </DialogHeader>

          {/* min-w-0: DialogContent is a grid — without it the long
              link out of the box instead of being truncated. */}
          <div className="space-y-6 py-2 min-w-0">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-4">
              <div>
                <p className="font-medium text-foreground">{lock.enabled ? t('siteLock.closedForVisitors') : t('siteLock.openForAll')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('siteLock.alwaysWorks')}
                </p>
              </div>
              <Switch aria-label={t('siteLock.closedForVisitors')} checked={lock.enabled} disabled={busy || !loaded} onCheckedChange={toggle} />
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">{t('siteLock.tempHome')}</h3>
              <div className="space-y-1.5">
                <Label htmlFor="lock-title">{t('pageContent.heading')}</Label>
                <Input id="lock-title" value={title ?? standard.title} onChange={(e) => setTitle(edited('title', e.target.value))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lock-message">{t('siteLock.text')}</Label>
                <Textarea id="lock-message" rows={3} value={message ?? standard.message} onChange={(e) => setMessage(edited('message', e.target.value))} />
              </div>
              <Button size="sm" variant="outline" disabled={!textDirty || busy}
                onClick={() => save({ ...lock, title, message }, t('siteLock.textSaved'))}>
                {t('siteLock.saveText')}
              </Button>
            </div>

            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">{t('siteLock.previewLinks')}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('siteLock.previewLinksHint')}
                </p>
              </div>

              {lock.previews.length > 0 && (
                <ul className="divide-y divide-border rounded-lg border border-border text-sm">
                  {lock.previews.map((p) => {
                    const active = isPreviewActive(p);
                    return (
                      <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <p className={`truncate ${active ? 'text-foreground' : 'text-muted-foreground line-through'}`}>{p.label}</p>
                          <p className="text-xs text-muted-foreground">
                            {p.expiresAt
                              ? t(active ? 'siteLock.validUntil' : 'siteLock.expired', { date: new Date(p.expiresAt).toLocaleString(localeFor(language), { dateStyle: 'short', timeStyle: 'short' }) })
                              : t('siteLock.validIndefinitely')}
                          </p>
                        </div>
                        <button aria-label={`${t('siteLock.removeLink')}: ${p.label}`} onClick={() => removeLink(p.id)} disabled={busy} title={t('siteLock.removeLink')}
                          className="text-muted-foreground hover:text-destructive transition-colors p-1 rounded">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <Input aria-label={t('siteLock.labelPlaceholder')} placeholder={t('siteLock.labelPlaceholder')} value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)} className="flex-1" />
                <Select value={validity} onValueChange={setValidity}>
                  <SelectTrigger aria-label={t('siteLock.validityLabel')} className="sm:w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {VALIDITY_OPTS.map((v) => <SelectItem key={v} value={v}>{t(`siteLock.validity.${v}`)}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button size="sm" onClick={createLink} disabled={busy || !loaded} className="sm:h-10">
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  {t('common.create')}
                </Button>
              </div>

              {createdUrl && (
                <div ref={createdRef} className="rounded-lg border border-accent/40 bg-accent/5 p-3 space-y-2">
                  <p className="text-xs font-medium text-foreground">{t('siteLock.newLink')}</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 min-w-0 truncate text-xs bg-background border border-border rounded px-2 py-1.5">{createdUrl}</code>
                    <Button aria-label={t('siteLock.copyLink')} size="sm" variant="outline" onClick={copy} className="shrink-0" title={t('siteLock.copyLink')}>
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <p className="text-xs text-muted-foreground border-t border-border pt-4">
              {t('siteLock.curtainNote')}
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
