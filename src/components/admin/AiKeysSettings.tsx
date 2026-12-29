import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Copy, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { localeFor } from '@/lib/formatDate';
import { helpTopicUrl } from '@/lib/helpLinks';
import { mcpServerName } from '@/lib/mcpName';
import { AiChangeLog } from '@/components/admin/AiChangeLog';
import {
  AI_AREAS, AI_KEYS_QUERY, AREA_LEVELS, DEFAULT_KEY_DAYS, MAX_KEY_DAYS, MAX_KEY_NAME, NO_ACCESS, createAiKey, dateInDays,
  deleteAiKey, fetchAiKeys, hasAccess, siteMcpUrl, updateAiKey, type AiKey, type AiKeyAccess, type AiLevel,
} from '@/lib/aiKeys';

/** The level of each area and the checkbox for unpublished content. Used when a key is created and when it is changed. */
function AccessFields({ value, onChange }: { value: AiKeyAccess; onChange: (v: AiKeyAccess) => void }) {
  const { t } = useTranslation('admin');
  const id = useId();
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium mb-2">{t('aiKeys.access')}</legend>
        {AI_AREAS.map((area) => (
          <div key={area} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Label htmlFor={`${id}-${area}`} className="w-28 font-normal">{t(`aiKeys.areas.${area}`)}</Label>
            <select id={`${id}-${area}`} value={value.levels[area]} className="border border-input rounded-lg px-3 py-2 text-sm bg-background"
              onChange={(e) => onChange({ ...value, levels: { ...value.levels, [area]: e.target.value as AiLevel } })}>
              {AREA_LEVELS[area].map((level) => <option key={level} value={level}>{t(`aiKeys.levels.${level}`)}</option>)}
            </select>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">{t('aiKeys.accessHint')}</p>
      </fieldset>
      <div className="flex items-start gap-3">
        <Checkbox id={`${id}-unpublished`} checked={value.readUnpublished} aria-describedby={`${id}-unpublished-hint`}
          onCheckedChange={(v) => onChange({ ...value, readUnpublished: v === true })} />
        <div>
          <Label htmlFor={`${id}-unpublished`} className="cursor-pointer">{t('aiKeys.unpublished')}</Label>
          <p id={`${id}-unpublished-hint`} className="text-xs text-muted-foreground">{t('aiKeys.unpublishedHint')}</p>
        </div>
      </div>
    </>
  );
}

/**
 * Admin → Connections: keys for the admin's own AI assistant. Off by default: without a key nothing is reachable.
 * A new key starts at no access everywhere, and is shown only once.
 */
export function AiKeysSettings() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { siteUrl } = useSiteSettings();
  const queryClient = useQueryClient();
  const keys = useQuery({ queryKey: AI_KEYS_QUERY, queryFn: fetchAiKeys, retry: false });
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState(() => dateInDays(DEFAULT_KEY_DAYS));
  const [access, setAccess] = useState<AiKeyAccess>(NO_ACCESS);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [editing, setEditing] = useState<AiKey | null>(null);
  const [toRevoke, setToRevoke] = useState<AiKey | null>(null);
  const [busy, setBusy] = useState(false);
  const date = (iso: string) => new Date(iso).toLocaleDateString(localeFor(language));
  const outdated = keys.data?.outdated === true;
  const help = helpTopicUrl('ai-assistant', language);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      await queryClient.invalidateQueries({ queryKey: AI_KEYS_QUERY });
    } catch (e) {
      const { message, hint } = e as Error & { hint?: string };
      const known = { too_many_keys: 'tooMany', invalid_expiry: 'invalidExpiry', no_such_key: 'gone', db_outdated: 'dbOutdated' }[hint ?? ''];
      toast.error(known ? t(`aiKeys.${known}`) : t('common.saveFailed', { msg: message }));
    } finally {
      setBusy(false);
    }
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success(t('aiKeys.copied')); }
    catch { toast.error(t('aiKeys.copyFailed')); }
  };
  const create = () => act(async () => {
    setNewKey(await createAiKey(name.trim(), expiry, access));
    setName(''); setAccess(NO_ACCESS); setExpiry(dateInDays(DEFAULT_KEY_DAYS));
  });
  const summary = (k: AiKey) => AI_AREAS.filter((a) => k.levels[a] !== 'none')
    .map((a) => `${t(`aiKeys.areas.${a}`)}: ${t(`aiKeys.levels.${k.levels[a]}`)}`)
    .concat(k.readUnpublished ? [t('aiKeys.unpublishedShort')] : []).join(' · ') || t('aiKeys.levels.none');

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-5">
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">{t('aiKeys.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('aiKeys.intro')}</p>
        {help && <a href={help} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">{t('aiKeys.help')}</a>}
      </div>

      {(keys.isError || outdated) && <p role="alert" className="text-sm text-destructive">{t(outdated ? 'aiKeys.dbOutdated' : 'aiKeys.loadFailed')}</p>}

      {!!keys.data?.keys.length && (
        <ul className="divide-y divide-border border border-border rounded-lg" aria-label={t('aiKeys.keys')}>
          {keys.data.keys.map((k) => {
            const expired = new Date(k.expiresAt) < new Date();
            return (
              <li key={k.id} className="flex items-start gap-1 p-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium break-words">{k.name}</p>
                  <p className="text-xs">{summary(k)}</p>
                  <p className="text-xs text-muted-foreground">
                    {t(expired ? 'aiKeys.expired' : 'aiKeys.expires', { date: date(k.expiresAt) })}
                    {' · '}
                    {k.lastUsedAt ? t('aiKeys.lastUsed', { date: date(k.lastUsedAt) }) : t('aiKeys.neverUsed')}
                  </p>
                </div>
                {!expired && !outdated && (
                  <Button type="button" size="icon" variant="ghost" disabled={busy} aria-label={t('aiKeys.changeAria', { name: k.name })} onClick={() => setEditing(k)}>
                    <Pencil className="w-4 h-4" aria-hidden="true" />
                  </Button>
                )}
                <Button type="button" size="icon" variant="ghost" disabled={busy} aria-label={t('aiKeys.revokeAria', { name: k.name })} onClick={() => setToRevoke(k)}>
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {newKey && (
        <div className="rounded-lg bg-muted p-3 space-y-3">
          <p role="status" className="text-sm font-medium">{t('aiKeys.keyOnce')}</p>
          <dl className="space-y-2">
            {[
              { label: t('aiKeys.connectorName'), value: mcpServerName(siteUrl) },
              { label: t('aiKeys.address'), value: siteMcpUrl() },
              { label: t('aiKeys.header'), value: 'Authorization' },
              { label: t('aiKeys.headerValue'), value: `Bearer ${newKey}` },
            ].map(({ label, value }) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="flex items-center gap-2">
                  <code className="flex-1 text-xs break-all">{value}</code>
                  <Button type="button" size="icon" variant="ghost" aria-label={t('aiKeys.copyAria', { what: label })} onClick={() => void copy(value)}>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-muted-foreground">{t('aiKeys.steps')}</p>
          {/* Approved wording. Not part of the privacy template: most sites have no AI assistant. */}
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('aiKeys.privacyTitle')}</p>
            <p className="text-sm text-muted-foreground">{t('aiKeys.privacyIntro')}</p>
            <div className="flex items-start gap-2">
              <blockquote className="flex-1 text-sm border-l-2 border-border pl-3">{t('aiKeys.privacyText')}</blockquote>
              <Button type="button" size="icon" variant="ghost" aria-label={t('aiKeys.copyAria', { what: t('aiKeys.privacyWhat') })} onClick={() => void copy(t('aiKeys.privacyText'))}>
                <Copy className="w-4 h-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setNewKey(null)}>{t('aiKeys.keySaved')}</Button>
        </div>
      )}

      {!outdated && (
        <details className="border border-border rounded-lg p-3">
          <summary className="text-sm font-medium cursor-pointer">{t('aiKeys.new')}</summary>
          <form className="space-y-4 mt-3" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <div className="space-y-1">
              <Label htmlFor="ai-key-name">{t('aiKeys.name')}</Label>
              <Input id="ai-key-name" value={name} maxLength={MAX_KEY_NAME} placeholder={t('aiKeys.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
            </div>
            <AccessFields value={access} onChange={setAccess} />
            <div className="space-y-1">
              <Label htmlFor="ai-key-expiry">{t('aiKeys.expiry')}</Label>
              <Input id="ai-key-expiry" type="date" className="w-44" value={expiry} min={dateInDays(0)} max={dateInDays(MAX_KEY_DAYS)} onChange={(e) => setExpiry(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t('aiKeys.expiryHint')}</p>
            </div>
            <Button type="submit" disabled={busy || !name.trim() || !expiry || !hasAccess(access)}>{t('aiKeys.create')}</Button>
          </form>
        </details>
      )}

      {keys.data && !outdated && <AiChangeLog keys={keys.data.keys} />}

      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('aiKeys.changeTitle', { name: editing?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('aiKeys.changeDesc')}</DialogDescription>
          </DialogHeader>
          {editing && <AccessFields value={editing} onChange={(v) => setEditing({ ...editing, ...v })} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
            <Button type="button" disabled={busy} onClick={() => {
              if (editing) void act(async () => { await updateAiKey(editing.id, editing); setEditing(null); });
            }}>{t('common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={toRevoke !== null} onOpenChange={(o) => { if (!o) setToRevoke(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('aiKeys.revokeTitle', { name: toRevoke?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{t('aiKeys.revokeDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (toRevoke) void act(() => deleteAiKey(toRevoke.id)); }}>{t('aiKeys.revoke')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
